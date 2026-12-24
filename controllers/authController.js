const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { pool } = require("../db"); // Path verify kar lena
const { findActiveSubscription } = require("../middleware/subscription");

function isSuperAdminRole(roleName) {
  const normalizedRole = String(roleName || "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() === "super admin";
  const compactRole = String(roleName || "").toLowerCase().replace(/[\s_-]+/g, "");
  return normalizedRole || compactRole === "superadmin";
}

/* ============================================================
   HELPER: Load permission slugs for a role
   ============================================================ */
async function loadPermissions(roleId) {
  if (!roleId) return [];
  try {
    const [perms] = await pool.execute(
      `SELECT p.slug FROM permissions p
       JOIN role_permissions rp ON rp.permission_id = p.id
       WHERE rp.role_id = ? AND p.status = 'active'`,
      [roleId],
    );
    return perms.map((p) => p.slug);
  } catch (err) {
    console.error("loadPermissions error:", err);
    return [];
  }
}

/* ============================================================
   1. LOGIN CONTROLLER (With Role + Status + BRANCH setup)
   ============================================================ */
exports.login = async (req, res) => {
  const { email, password, rememberMe } = req.body;

  const renderError = (msg) => {
    return res.render("auth/login", {
      title: "Login | ManageHub",
      error: msg,
      success: null,
    });
  };

  if (!email || !password) {
    return renderError("Email and password are required.");
  }

  try {
    // 1. Fetch user + role + home branch
    const [users] = await pool.execute(
      `SELECT 
        u.id, u.name, u.email, u.password, u.shop_id, u.role_id, u.status,
        u.home_branch_id,
        r.role_name 
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       WHERE u.email = ? LIMIT 1`,
      [email],
    );

    if (!users.length) {
      return renderError("Invalid email or password.");
    }

    const user = users[0];

    // 2. STRICT STATUS CHECK
    const currentStatus = user.status
      ? user.status.toString().trim()
      : "active";
    if (currentStatus !== "active") {
      console.log(`❌ LOGIN BLOCKED: User is ${currentStatus}`);
      return renderError(
        `Your account is currently ${currentStatus}. Please contact support.`,
      );
    }

    // 3. Password Verify
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return renderError("Invalid email or password.");
    }

    let postLoginRedirect = "/dashboard";
    if (isSuperAdminRole(user.role_name)) {
      postLoginRedirect = "/admin/dashboard";
    } else if (user.shop_id) {
      const activeSubscription = await findActiveSubscription(user.shop_id);
      if (!activeSubscription) {
        postLoginRedirect = "/subscription/plans?required=1";
      }
    }

    // 4. Resolve branch: prefer home_branch_id, fallback to shop's main branch

    // Inside exports.login — after password verification:

    let branchId = user.home_branch_id || null;
    if (!branchId && user.shop_id) {
      const [branches] = await pool.execute(
        `SELECT id FROM branches WHERE shop_id = ?
         ORDER BY is_main DESC, created_at ASC LIMIT 1`,
        [user.shop_id],
      );
      if (branches.length > 0) {
        branchId = branches[0].id;
        // Also update home_branch_id in DB so it's consistent
        await pool.execute("UPDATE users SET home_branch_id = ? WHERE id = ?", [
          branchId,
          user.id,
        ]);
      }
    }

    const permissions = await loadPermissions(user.role_id);

    req.session.userId = user.id;
    req.session.shopId = user.shop_id;
    req.session.roleId = user.role_id;
    req.session.roleName = user.role_name || "User";
    req.session.username = user.name;
    req.session.userEmail = user.email;
    req.session.branchId = branchId; // active = home
    req.session.permissions = permissions;

    if (rememberMe) {
      req.session.cookie.maxAge = 30 * 24 * 60 * 60 * 1000; // 30 Days
    }

    // 7. Save session BEFORE redirect (prevents race conditions)
    return req.session.save((err) => {
      if (err) {
        console.error("❌ Session save error:", err);
        return renderError(
          "Login failed due to a session error. Please try again.",
        );
      }

      console.log(
        `✅ Login Successful: ${user.email} | role=${user.role_name} | branch=${branchId}`,
      );

      console.log(`✅ Login redirect: ${postLoginRedirect}`);
      return res.redirect(postLoginRedirect);
    });
  } catch (err) {
    console.error("❌ Login Error:", err);
    return renderError("Login failed due to a server error. Please try again.");
  }
};

/* ============================================================
   2. LOGOUT CONTROLLER
   ============================================================ */
exports.logout = (req, res) => {
  const username = req.session?.username;
  req.session.destroy((err) => {
    if (err) console.error("Logout error:", err);
    res.clearCookie("managehub.sid");
    console.log(`🔒 User logged out: ${username}`);
    res.redirect("/login");
  });
};

/* ============================================================
   3. FORGOT PASSWORD
   ============================================================ */
exports.showForgotPassword = (req, res) => {
  if (req.session?.userId) return res.redirect("/dashboard");
  res.render("auth/forgot-password", {
    title: "Forgot Password | ManageHub",
    error: null,
    success: null,
  });
};

exports.forgotPassword = async (req, res) => {
  const { email } = req.body;

  if (!email) {
    return res.render("auth/forgot-password", {
      title: "Forgot Password | ManageHub",
      error: "Email is required",
      success: null,
    });
  }

  try {
    const [users] = await pool.execute(
      "SELECT id, name, email, status FROM users WHERE email = ? LIMIT 1",
      [email],
    );

    if (users.length) {
      const user = users[0];

      if (user.status !== "active") {
        return res.render("auth/forgot-password", {
          title: "Forgot Password",
          error: "Your account is inactive. Please contact support.",
          success: null,
        });
      }

      await pool.execute(
        "DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL",
        [user.id],
      );

      const token = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + 1);

      const resetId = crypto.randomUUID();
      await pool.execute(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`,
        [resetId, user.id, tokenHash, expiresAt],
      );

      const resetUrl = `${req.protocol}://${req.get("host")}/reset-password/${token}`;
      console.log(`🔑 Password reset link for ${email}: ${resetUrl}`);

      // await sendEmail(user.email, 'Reset Password', `Click here: ${resetUrl}`);
    }

    res.render("auth/forgot-password", {
      title: "Forgot Password",
      error: null,
      success:
        "If an account exists with this email, you will receive a password reset link shortly.",
    });
  } catch (err) {
    console.error("Forgot password error:", err);
    res.render("auth/forgot-password", {
      title: "Forgot Password",
      error: "Unable to process request. Please try again later.",
      success: null,
    });
  }
};

/* ============================================================
   4. RESET PASSWORD
   ============================================================ */
exports.showResetPassword = async (req, res) => {
  if (req.session?.userId) return res.redirect("/dashboard");
  const { token } = req.params;

  try {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

    const [tokens] = await pool.execute(
      `SELECT user_id FROM password_reset_tokens 
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW() LIMIT 1`,
      [tokenHash],
    );

    if (!tokens.length) {
      return res.render("auth/reset-password", {
        title: "Reset Password",
        error: "This password reset link is invalid or has expired.",
        token: null,
        valid: false,
      });
    }

    res.render("auth/reset-password", {
      title: "Reset Password",
      error: null,
      token: token,
      valid: true,
    });
  } catch (err) {
    console.error("Reset page error:", err);
    res.render("auth/reset-password", {
      title: "Reset Password",
      error: "Unable to verify reset link. Please try again.",
      token: null,
      valid: false,
    });
  }
};

exports.resetPassword = async (req, res) => {
  const { token } = req.params;
  const { password, confirmPassword } = req.body;

  if (!password || password.length < 6) {
    return res.render("auth/reset-password", {
      title: "Reset Password",
      error: "Password must be at least 6 characters",
      token: token,
      valid: true,
    });
  }

  if (password !== confirmPassword) {
    return res.render("auth/reset-password", {
      title: "Reset Password",
      error: "Passwords do not match",
      token: token,
      valid: true,
    });
  }

  try {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

    const [tokens] = await pool.execute(
      `SELECT user_id FROM password_reset_tokens 
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW() LIMIT 1`,
      [tokenHash],
    );

    if (!tokens.length) {
      return res.render("auth/reset-password", {
        title: "Reset Password",
        error: "This password reset link is invalid or has expired.",
        token: null,
        valid: false,
      });
    }

    const userId = tokens[0].user_id;
    const hashedPassword = await bcrypt.hash(password, 10);

    await pool.execute(
      "UPDATE users SET password = ?, updated_at = NOW() WHERE id = ?",
      [hashedPassword, userId],
    );

    await pool.execute(
      "UPDATE password_reset_tokens SET used_at = NOW() WHERE token_hash = ?",
      [tokenHash],
    );

    res.redirect(
      "/login?success=Password reset successfully! Please login with your new password.",
    );
  } catch (err) {
    console.error("Reset password error:", err);
    res.render("auth/reset-password", {
      title: "Reset Password",
      error: "Unable to reset password. Please try again.",
      token: token,
      valid: true,
    });
  }
};
