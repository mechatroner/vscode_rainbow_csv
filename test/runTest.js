'use strict';

const child_process = require('child_process');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');
const zlib = require('zlib');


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


function copy_dir_sync(src_dir, dst_dir) {
    fs.mkdirSync(dst_dir, { recursive: true });
    let entries = fs.readdirSync(src_dir, { withFileTypes: true });
    for (let entry of entries) {
        let src_path = path.join(src_dir, entry.name);
        let dst_path = path.join(dst_dir, entry.name);
        if (entry.isDirectory()) {
            copy_dir_sync(src_path, dst_path);
        } else {
            fs.copyFileSync(src_path, dst_path);
        }
    }
}


function download_url(url, redirects_left) {
    return new Promise(function(resolve, reject) {
        if (redirects_left < 0) {
            reject(new Error('Too many HTTP redirects while downloading VSIX'));
            return;
        }
        let req = https.get(url, { headers: { 'Accept-Encoding': 'gzip' } }, function(res) {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume();
                resolve(download_url(res.headers.location, redirects_left - 1));
                return;
            }
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error(`Marketplace download failed with HTTP ${res.statusCode}: ${url}`));
                return;
            }
            let chunks = [];
            res.on('data', function(chunk) {
                chunks.push(chunk);
            });
            res.on('end', function() {
                let body = Buffer.concat(chunks);
                if (res.headers['content-encoding'] === 'gzip') {
                    try {
                        body = zlib.gunzipSync(body);
                    } catch (err) {
                        reject(err);
                        return;
                    }
                }
                resolve(body);
            });
            res.on('error', reject);
        });
        req.on('error', reject);
    });
}


async function download_marketplace_vsix(repo_root, version_override, dst_dir) {
    let pkg = JSON.parse(fs.readFileSync(path.join(repo_root, 'package.json'), 'utf8'));
    let version = version_override || pkg.version;
    let url = `https://marketplace.visualstudio.com/_apis/public/gallery/publishers/${encodeURIComponent(pkg.publisher)}/vsextensions/${encodeURIComponent(pkg.name)}/${encodeURIComponent(version)}/vspackage`;
    let vsix_path = path.join(dst_dir, `${pkg.name}-${version}.vsix`);
    console.log(`Downloading ${pkg.publisher}.${pkg.name}@${version} from Marketplace...`);
    let data = await download_url(url, 5);
    fs.writeFileSync(vsix_path, data);
    console.log(`Downloaded VSIX (${data.length} bytes): ${vsix_path}`);
    return vsix_path;
}


function extract_vsix(vsix_path, dst_dir) {
    fs.mkdirSync(dst_dir, { recursive: true });
    let result = null;
    if (process.platform === 'win32') {
        let zip_path = path.join(dst_dir, '__package.zip');
        fs.copyFileSync(vsix_path, zip_path);
        let ps_cmd = `Expand-Archive -LiteralPath '${zip_path.replace(/'/g, "''")}' -DestinationPath '${dst_dir.replace(/'/g, "''")}' -Force`;
        result = child_process.spawnSync('powershell', ['-NoProfile', '-Command', ps_cmd], { stdio: 'inherit' });
        try {
            fs.unlinkSync(zip_path);
        } catch (_e) {
            // Ignore cleanup error.
        }
    } else {
        result = child_process.spawnSync('unzip', ['-q', vsix_path, '-d', dst_dir], { stdio: 'inherit' });
    }
    if (result.error) {
        throw new Error(`Failed to extract VSIX (${vsix_path}): ${result.error.message}`);
    }
    if (result.status !== 0) {
        throw new Error(`Failed to extract VSIX (${vsix_path}), exit code ${result.status}`);
    }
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
        return 1;
    }
    if (result.status !== 0) {
        console.error('Unit tests failed, aborting integration tests.');
        return result.status === null ? 1 : result.status;
    }
    return 0;
}


function parse_cli_args(argv) {
    let delay_ms = null;
    let vsix_path = null;
    let marketplace = false;
    let marketplace_version = null;
    for (let i = 0; i < argv.length; i++) {
        let arg = argv[i];
        if (arg.startsWith('--delay-ms=')) {
            delay_ms = arg.slice('--delay-ms='.length);
        } else if (arg === '--delay-ms' && i + 1 < argv.length) {
            delay_ms = argv[++i];
        } else if (arg.startsWith('--vsix=')) {
            vsix_path = arg.slice('--vsix='.length);
        } else if (arg === '--vsix' && i + 1 < argv.length) {
            vsix_path = argv[++i];
        } else if (arg === '--marketplace') {
            marketplace = true;
            if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
                marketplace_version = argv[++i];
            }
        } else if (arg.startsWith('--marketplace=')) {
            marketplace = true;
            marketplace_version = arg.slice('--marketplace='.length);
        } else {
            console.error(`Unknown argument: ${arg}`);
            console.error('Usage: node ./test/runTest.js [--delay-ms <ms>] [--vsix <path> | --marketplace [version]]');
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
    if (vsix_path !== null && marketplace) {
        console.error('Options --vsix and --marketplace cannot be used together.');
        process.exit(1);
    }
    return {
        delay_ms: delay_ms,
        vsix_path: vsix_path,
        marketplace: marketplace,
        marketplace_version: marketplace_version
    };
}


async function main() {
    let cli_args = parse_cli_args(process.argv.slice(2));
    console.log('starting my rainbow csv tests');
    let repo_root = path.resolve(__dirname, '..');

    // On macOS, os.tmpdir() (/var/folders/...) can exceed the 103-char Unix domain socket limit for VSCode's IPC handle.
    let tmp_base = process.platform === 'win32' ? os.tmpdir() : '/tmp';
    let temp_root = fs.mkdtempSync(path.join(tmp_base, 'rcsv-test-'));
    let user_data_dir = path.join(temp_root, 'u');
    let extensions_dir = path.join(temp_root, 'e');
    fs.mkdirSync(user_data_dir, { recursive: true });
    fs.mkdirSync(extensions_dir, { recursive: true });

    let exit_code = 1;
    try {
        let extension_development_path = repo_root;
        let vsix_path = null;
        if (cli_args.marketplace) {
            vsix_path = await download_marketplace_vsix(repo_root, cli_args.marketplace_version, temp_root);
        } else if (cli_args.vsix_path !== null) {
            vsix_path = path.resolve(cli_args.vsix_path);
            if (!fs.existsSync(vsix_path)) {
                throw new Error(`VSIX file not found: ${vsix_path}`);
            }
        }

        if (vsix_path !== null) {
            let extract_dir = path.join(temp_root, 'v');
            console.log(`Extracting VSIX: ${vsix_path}`);
            extract_vsix(vsix_path, extract_dir);
            extension_development_path = path.join(extract_dir, 'extension');
            let extracted_pkg = JSON.parse(fs.readFileSync(path.join(extension_development_path, 'package.json'), 'utf8'));
            console.log(`Testing packaged extension: ${extracted_pkg.publisher}.${extracted_pkg.name}@${extracted_pkg.version}`);
            // Copy local test/ into the extracted extension so in-process requires resolve against the VSIX code.
            copy_dir_sync(path.join(repo_root, 'test'), path.join(extension_development_path, 'test'));
        }

        let unit_exit_code = run_unit_tests(extension_development_path);
        if (unit_exit_code !== 0) {
            exit_code = unit_exit_code;
            return;
        }

        let test_dir = path.join(extension_development_path, 'test');
        let test_workspace = path.join(test_dir, 'test.code-workspace');
        let extension_tests_path = path.join(test_dir, 'suite', 'index');
        let vscode_bin = find_vscode_executable();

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

        let result = child_process.spawnSync(vscode_bin, args, { stdio: 'inherit', env: spawn_env });
        if (result.error) {
            console.error(`Failed to launch VSCode (${vscode_bin}): ${result.error.message}`);
            console.error('Set VSCODE_BIN=/path/to/code or ensure VS Code is installed.');
            exit_code = 1;
        } else {
            exit_code = result.status === null ? 1 : result.status;
        }
    } catch (err) {
        console.error(err.message || String(err));
        exit_code = 1;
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
