const UPDATE_QUIT_FLAG = '--quit-for-update';
const UPDATE_QUIT_DATA = Object.freeze({ vantageCommand: 'quit-for-update' });

function isUpdateQuitRelay({ platform, isPackaged, argv }) {
    return platform === 'win32' && isPackaged && argv.slice(1).includes(UPDATE_QUIT_FLAG);
}

function isUpdateQuitRequest({ platform, isPackaged, data }) {
    return platform === 'win32' && isPackaged && data?.vantageCommand === UPDATE_QUIT_DATA.vantageCommand;
}

function relayUpdateQuit(app) {
    // If the original instance already quit, acquire the lock briefly and
    // exit without creating windows, touching diagnostics or starting servers.
    app.requestSingleInstanceLock(UPDATE_QUIT_DATA);
    app.exit(0);
}

module.exports = { isUpdateQuitRelay, isUpdateQuitRequest, relayUpdateQuit };
