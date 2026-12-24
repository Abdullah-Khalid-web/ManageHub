require('dotenv').config();
const app = require('./app');
const net = require('net');

const PREFERRED_PORT = parseInt(process.env.PORT || '3000', 10);
const ELECTRON_PREFERRED_PORT = parseInt(process.env.ELECTRON_PORT_BASE || '3500', 10);

// Check if a port is free
function isPortFree(port) {
    return new Promise((resolve) => {
        const tester = net.createServer()
            .once('error', () => resolve(false))
            .once('listening', () => tester.close(() => resolve(true)))
            .listen(port, '0.0.0.0');
    });
}

// Find a free port starting from preferred
async function findFreePort(preferred) {
    for (let port = preferred; port < preferred + 20; port++) {
        if (await isPortFree(port)) return port;
    }
    return preferred; // fallback, will error at listen
}

function startServer() {
    return new Promise(async (resolve, reject) => {
        const isElectron = !!process.env.ELECTRON_START;
        let port = PREFERRED_PORT;

        if (isElectron) {
            // In Electron mode, find a free port so we don't clash with any running web server
            port = await findFreePort(ELECTRON_PREFERRED_PORT);
            process.env.ELECTRON_PORT = String(port);
        }

        const server = app.listen(port, () => {
            resolve(server);
        });

        server.on('error', (err) => {
            reject(err);
        });
    });
}

// If not running in Electron, start server normally
if (!process.env.ELECTRON_START) {
    startServer().catch((err) => {
        console.error('Failed to start server:', err);
    });
}

module.exports = { startServer };
