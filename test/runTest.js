'use strict';

const child_process = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');


function find_vscode_executable() {
    if (process.env.VSCODE_BIN) {
        return process.env.VSCODE_BIN;
    }
    let candidates = [];
    if (process.platform === 'darwin') {
        candidates = [
            '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
            '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
            '/Applications/Visual Studio Code - Insiders.app/Contents/MacOS/Code - Insiders',
            '/Applications/Visual Studio Code - Insiders.app/Contents/MacOS/Electron',
            '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
        ];
    } else if (process.platform === 'win32') {
        let local_app_data = process.env.LOCALAPPDATA || '';
        let program_files = process.env.ProgramFiles || '';
        candidates = [
            path.join(local_app_data, 'Programs', 'Microsoft VS Code', 'Code.exe'),
            path.join(program_files, 'Microsoft VS Code', 'Code.exe')
        ];
    } else {
        candidates = [
            '/usr/share/code/code',
            '/usr/bin/code',
            '/snap/bin/code'
        ];
    }
    for (let candidate of candidates) {
        if (candidate && fs.existsSync(candidate)) {
            return candidate;
        }
    }
    return 'code';
}


function run_unit_tests(extension_development_path) {
    let unit_tests_path = path.join(extension_development_path, 'test', 'suite', 'run_unit_tests.js');
    console.log(`Running unit tests: ${unit_tests_path}`);
    let result = child_process.spawnSync(process.execPath, [unit_tests_path], {
        cwd: extension_development_path,
        stdio: 'inherit'
    });
    if (result.error) {
        console.error(`Failed to run unit tests: ${result.error.message}`);
        process.exit(1);
    }
    if (result.status !== 0) {
        console.error('Unit tests failed, aborting integration tests.');
        process.exit(result.status === null ? 1 : result.status);
    }
}


function parse_cli_args(argv) {
    let delay_ms = null;
    for (let i = 0; i < argv.length; i++) {
        let arg = argv[i];
        if (arg.startsWith('--delay-ms=')) {
            delay_ms = arg.slice('--delay-ms='.length);
        } else if (arg === '--delay-ms' && i + 1 < argv.length) {
            delay_ms = argv[++i];
        } else {
            console.error(`Unknown argument: ${arg}`);
            console.error('Usage: node ./test/runTest.js [--delay-ms <ms>]');
            process.exit(1);
        }
    }
    if (delay_ms !== null) {
        let parsed = Number(delay_ms);
        if (!Number.isFinite(parsed) || parsed < 0) {
            console.error(`Invalid --delay-ms value: ${delay_ms}`);
            process.exit(1);
        }
    }
    return { delay_ms: delay_ms };
}


function main() {
    let cli_args = parse_cli_args(process.argv.slice(2));
    console.log('starting my rainbow csv tests');
    let extension_development_path = path.resolve(__dirname, '..');
    run_unit_tests(extension_development_path);

    let test_workspace = path.resolve(__dirname, 'test.code-workspace');
    let extension_tests_path = path.resolve(__dirname, 'suite', 'index');

    let vscode_bin = find_vscode_executable();
    // On macOS, os.tmpdir() (/var/folders/...) can exceed the 103-char Unix domain socket limit for VSCode's IPC handle.
    let tmp_base = process.platform === 'win32' ? os.tmpdir() : '/tmp';
    let temp_root = fs.mkdtempSync(path.join(tmp_base, 'rcsv-test-'));
    let user_data_dir = path.join(temp_root, 'u');
    let extensions_dir = path.join(temp_root, 'e');
    fs.mkdirSync(user_data_dir, { recursive: true });
    fs.mkdirSync(extensions_dir, { recursive: true });

    let args = [
        test_workspace,
        `--extensionDevelopmentPath=${extension_development_path}`,
        `--extensionTestsPath=${extension_tests_path}`,
        `--user-data-dir=${user_data_dir}`,
        `--extensions-dir=${extensions_dir}`,
        '--disable-extensions',
        '--disable-gpu-sandbox',
        '--skip-welcome',
        '--skip-release-notes',
        '--disable-workspace-trust'
    ];

    let spawn_env = Object.assign({}, process.env);
    delete spawn_env.ELECTRON_RUN_AS_NODE;
    if (cli_args.delay_ms !== null) {
        spawn_env.RAINBOW_CSV_TEST_DELAY_MS = cli_args.delay_ms;
    }

    console.log(`Launching VSCode integration tests with: ${vscode_bin}`);
    console.log(`extensionDevelopmentPath: ${extension_development_path}`);
    console.log(`extensionTestsPath: ${extension_tests_path}`);

    let exit_code = 1;
    try {
        let result = child_process.spawnSync(vscode_bin, args, { stdio: 'inherit', env: spawn_env });
        if (result.error) {
            console.error(`Failed to launch VSCode (${vscode_bin}): ${result.error.message}`);
            console.error('Set VSCODE_BIN=/path/to/code or ensure VS Code is installed.');
            exit_code = 1;
        } else {
            exit_code = result.status === null ? 1 : result.status;
        }
    } finally {
        try {
            fs.rmSync(temp_root, { recursive: true, force: true });
        } catch (_e) {
            // Ignore temp dir cleanup errors.
        }
    }
    process.exit(exit_code);
}

main();
