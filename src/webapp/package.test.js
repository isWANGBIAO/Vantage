import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const packageJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const preloadSource = readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8');
const signMacAdHocSource = readFileSync(new URL('./scripts/sign-mac-ad-hoc.cjs', import.meta.url), 'utf8');
const viteBuildScriptSource = readFileSync(new URL('./scripts/vite-build.mjs', import.meta.url), 'utf8');
const runBatSource = readFileSync(new URL('../../RUN.bat', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

test('tracked build info stays a neutral placeholder between packages', () => {
  const buildInfo = JSON.parse(readFileSync(new URL('./build-info.json', import.meta.url), 'utf8'));

  assert.deepEqual(buildInfo, {
    version: null,
    build_date: null,
    build_commit: null,
  });
});

test('package exposes frontend test and check scripts', () => {
  assert.ok(packageJson.scripts.test);
  assert.ok(packageJson.scripts.check);
  assert.ok(packageJson.scripts['electron:package']);
  assert.match(packageJson.scripts.test, /node --test/);
  assert.equal(packageJson.scripts.build, 'node scripts/vite-build.mjs');
  assert.match(packageJson.scripts.check, /npm run test/);
  assert.equal(packageJson.scripts['electron:package'], 'electron-builder');
});

test('private avatar assets stay out of the desktop archive and backend resources', () => {
  const { files, extraResources, nsis } = packageJson.build;
  assert.ok(files.includes('!**/*.{glb,gltf,blend,blend1,npz}'));
  const runtime = extraResources.find(entry => entry.to === 'backend-runtime/VantageBackend');
  assert.ok(runtime.filter.includes('!**/*.{glb,gltf,blend,blend1}'));
  assert.equal(nsis.deleteAppDataOnUninstall, false);
});

test('Never Stop ships inside Vantage, without a second desktop entry point', () => {
  assert.ok(packageJson.build.files.includes('never-stop/core/**/*.cjs'));
  assert.ok(packageJson.build.files.includes('never-stop/never_stop_execution_principles_v0_1.md'));
  assert.ok(!packageJson.build.files.includes('!node_modules/**/*'));
  assert.ok(packageJson.scripts['never-stop:test']);
  assert.equal(packageJson.scripts['never-stop:build'], undefined);
  assert.equal(packageJson.scripts['never-stop:start'], undefined);
  assert.equal(packageJson.scripts['never-stop:package'], undefined);
  assert.match(packageJson.scripts.test, /src\/\*\*\/\*\.test\.cjs/);
});

test('build script normalizes junction paths before invoking Vite', () => {
  assert.ok(existsSync(new URL('./scripts/vite-build.mjs', import.meta.url)));
  assert.ok(viteBuildScriptSource.includes('realpathSync'));
  assert.ok(viteBuildScriptSource.includes("path.join("));
  assert.ok(viteBuildScriptSource.includes("'vite.js'"));
  assert.ok(viteBuildScriptSource.includes("[viteCli, 'build', webappRoot]"));
});

test('package bundles the backend runtime and installer shortcuts for Windows', () => {
  assert.ok(packageJson.build.files.includes('src/utils/**/*.cjs'));
  assert.equal(packageJson.build.afterPack, './scripts/sign-mac-ad-hoc.cjs');
  assert.deepEqual(packageJson.build.win.target, ['nsis']);
  assert.deepEqual(packageJson.build.mac.target, [
    { target: 'dmg', arch: ['arm64'] },
    { target: 'zip', arch: ['arm64'] },
  ]);
  assert.equal(packageJson.build.mac.category, 'public.app-category.healthcare-fitness');
  assert.ok(Array.isArray(packageJson.build.extraResources));
  assert.ok(
    packageJson.build.extraResources.some(
      (entry) =>
        entry.from === '../../build/backend-runtime/stage/VantageBackend'
        && entry.to === 'backend-runtime/VantageBackend',
    ),
  );
  assert.ok(
    packageJson.build.win.extraResources.some(
      (entry) => entry.from === 'cli' && entry.to === 'cli-bin',
    ),
    'the CLI launcher and PATH helper must be shipped beside the bundled backend',
  );
  assert.equal(packageJson.build.nsis.include, 'build/installer.nsh');
  const cliLauncher = readFileSync(new URL('./cli/vantage.cmd', import.meta.url), 'utf8');
  const pathHelper = readFileSync(new URL('./cli/vantage-cli-path.ps1', import.meta.url), 'utf8');
  const installer = readFileSync(new URL('./build/installer.nsh', import.meta.url), 'utf8');
  assert.match(cliLauncher, /VantageBackend\.exe/i);
  assert.match(cliLauncher, /--run-cli %\*/i);
  assert.equal(/Vantage\.exe|electron/i.test(cliLauncher), false);
  assert.match(pathHelper, /Update-PathValue/);
  assert.match(pathHelper, /CurrentUser/);
  assert.match(installer, /customInstall/);
  assert.match(installer, /customUnInstall/);
  assert.match(installer, /vantage-cli-path\.ps1/);
  assert.match(installer, /resources\\cli-bin/);
  assert.match(installer, /\$\{If\}\s+\$0\s+!=\s+"0"/);
  assert.match(installer, /could not be added to the user PATH/i);
  assert.equal(/\bAbort\b/i.test(installer), false, 'PATH failure must not abort installation');
  assert.equal(packageJson.build.nsis.oneClick, false);
  assert.equal(packageJson.build.nsis.allowToChangeInstallationDirectory, true);
  assert.equal(packageJson.build.nsis.createDesktopShortcut, 'always');
  assert.equal(packageJson.build.nsis.createStartMenuShortcut, true);
  assert.equal(packageJson.build.nsis.shortcutName, 'Vantage');
  assert.equal(packageJson.build.nsis.deleteAppDataOnUninstall, false);
  assert.equal(packageJson.build.nsis.warningsAsErrors, false);
  assert.deepEqual(packageJson.build.nsis.customNsisBinary, {
    url: 'https://github.com/SoundSafari/NSISBI-ElectronBuilder/releases/download/1.0.0/nsisbi-electronbuilder-3.10.3.7z',
    checksum: '374cfc092fd1bd1898472df627549ecc165b0d6ba88e82deba085673aec95336',
  });
  assert.match(packageJson.build.nsis.customNsisBinary.checksum, /^[a-f0-9]{64}$/);
});

test('macOS build hook rejects Intel and mixed-architecture packages without affecting Windows', () => {
  assert.equal(packageJson.build.beforePack, './scripts/require-macos-arm64.cjs');
  const guard = require(packageJson.build.beforePack);
  const { Arch } = require('electron-builder');
  const macTarget = { electronPlatformName: 'darwin', arch: Arch.arm64 };
  const nativeMac = {
    hostPlatform: 'darwin',
    hostArch: 'arm64',
    inspectArchitectures: (binary) => {
      assert.match(binary.replaceAll('\\', '/'), /build\/backend-runtime\/stage\/VantageBackend\/VantageBackend$/);
      return 'arm64\n';
    },
  };
  assert.doesNotThrow(() => guard(macTarget, nativeMac));
  assert.doesNotThrow(() => guard({ electronPlatformName: 'win32', arch: Arch.x64 }));
  assert.throws(() => guard(macTarget, { ...nativeMac, hostArch: 'x64' }), /native Apple Silicon/);
  assert.throws(() => guard(macTarget, { ...nativeMac, hostPlatform: 'win32' }), /native Apple Silicon/);
  for (const arch of [Arch.x64, Arch.universal]) {
    assert.throws(() => guard({ ...macTarget, arch }, nativeMac), /arm64 target/);
  }
  for (const staleArchs of ['x86_64', 'x86_64 arm64']) {
    assert.throws(() => guard(macTarget, {
      ...nativeMac, inspectArchitectures: () => staleArchs,
    }), /VantageBackend must be arm64-only/);
  }
  assert.throws(() => guard(macTarget, {
    ...nativeMac, inspectArchitectures: () => { throw new Error('not Mach-O'); },
  }), /Cannot verify the staged macOS VantageBackend/);
});

test('Vantage user PATH registration is reversible and preserves unrelated entries', (t) => {
  if (process.platform !== 'win32') {
    t.skip('the installer PATH helper uses the Windows registry and path rules');
    return;
  }

  const helper = new URL('./cli/vantage-cli-path.ps1', import.meta.url);
  const directory = 'C:\\Program Files\\Vantage\\resources\\cli-bin';
  const existing = 'C:\\Existing;C:\\PROGRAM FILES\\VANTAGE\\resources\\CLI-BIN;C:\\Tail';
  const runHelper = (action, pathValue) => execFileSync(
    'powershell.exe',
    [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', fileURLToPath(helper),
      '-Action', action,
      '-Directory', directory,
      '-PathValue', pathValue,
      '-TestPathValue',
    ],
    { encoding: 'utf8', windowsHide: true },
  );

  const added = runHelper('Add', existing);
  assert.equal(added, `${directory};C:\\Existing;C:\\Tail`);
  assert.equal(runHelper('Remove', added), 'C:\\Existing;C:\\Tail');
  assert.equal(runHelper('Add', added), added, 'repeated installs must not duplicate the entry');
});

test('preload does not emit startup console noise', () => {
  assert.equal(preloadSource.includes("console.log('Electron preload script loaded')"), false);
});

test('preload can prime renderer camera access for macOS permission prompts', () => {
  assert.ok(preloadSource.includes("ipcRenderer.on('camera:prime-renderer-access'"));
  assert.ok(preloadSource.includes("navigator.mediaDevices.getUserMedia({ video: true, audio: false })"));
  assert.ok(preloadSource.includes("ipcRenderer.send('camera:renderer-access-result'"));
  assert.ok(preloadSource.includes('rendererCameraPrimeStream'));
  assert.ok(preloadSource.includes('consumeRendererCameraPrimeStream'));
  assert.ok(preloadSource.includes('stopRendererCameraStream'));
});

test('preload can bridge renderer camera frames to the main process', () => {
  assert.ok(preloadSource.includes("CAMERA_FRAME_BRIDGE_START_CHANNEL = 'camera:start-frame-bridge'"));
  assert.ok(preloadSource.includes("CAMERA_FRAME_CHANNEL = 'camera:renderer-frame'"));
  assert.ok(preloadSource.includes("CAMERA_FRAME_BRIDGE_ERROR_CHANNEL = 'camera:frame-bridge-error'"));
  assert.ok(preloadSource.includes("navigator.mediaDevices.getUserMedia({"));
  assert.ok(preloadSource.includes('stream = consumeRendererCameraPrimeStream()'));
  assert.ok(preloadSource.includes('playVideoWithTimeout'));
  assert.ok(preloadSource.includes("renderer camera video play timed out"));
  assert.ok(preloadSource.includes('(document.body || document.documentElement)?.appendChild(video)'));
  assert.ok(preloadSource.includes("typeof ImageCapture === 'function'"));
  assert.ok(preloadSource.includes('imageCapture.grabFrame()'));
  assert.ok(preloadSource.includes("renderer camera grabFrame timed out"));
  assert.ok(preloadSource.includes('async function createRendererCameraVideo(stream)'));
  assert.ok(preloadSource.includes("mode = 'video';"));
  assert.ok(preloadSource.includes('rendererCameraBridge.video = video'));
  assert.ok(preloadSource.includes('reportRendererCameraBridgeError'));
  assert.ok(preloadSource.includes("return { started: true, mode };"));
  assert.ok(preloadSource.includes("canvas.toBlob(resolve, 'image/jpeg', quality)"));
  assert.ok(preloadSource.includes('Buffer.from(arrayBuffer)'));
  assert.ok(preloadSource.includes('ipcRenderer.send(CAMERA_FRAME_CHANNEL, buffer)'));
  assert.ok(preloadSource.includes('camera:frame-bridge-result'));
});

test('macOS packaging hook ad-hoc signs the finished app bundle from a temp copy', () => {
  assert.equal(packageJson.build.afterPack, './scripts/sign-mac-ad-hoc.cjs');
  assert.ok(signMacAdHocSource.includes("context?.electronPlatformName !== 'darwin'"));
  assert.ok(signMacAdHocSource.includes("process.env.VANTAGE_MAC_CODESIGN_IDENTITY || '-'"));
  assert.ok(signMacAdHocSource.includes("process.env.VANTAGE_MAC_CODESIGN_STABLE_REQUIREMENT !== '0'"));
  assert.ok(signMacAdHocSource.includes('readBundleIdentifier'));
  assert.ok(signMacAdHocSource.includes('readCachedBundleIdentifier'));
  assert.ok(signMacAdHocSource.includes('CFBundleIdentifier'));
  assert.ok(signMacAdHocSource.includes('nearestAppBundlePath'));
  assert.ok(signMacAdHocSource.includes('stableCodeIdentifierForPath'));
  assert.ok(signMacAdHocSource.includes('stableDesignatedRequirement'));
  assert.ok(signMacAdHocSource.includes('=designated => identifier'));
  assert.ok(signMacAdHocSource.includes("`${signingOptions.bundleIdentifier}.VantageBackend`"));
  assert.ok(signMacAdHocSource.includes("'--identifier'"));
  assert.ok(signMacAdHocSource.includes('walkAsync'));
  assert.ok(signMacAdHocSource.includes('isMachOFile'));
  assert.ok(signMacAdHocSource.includes("fs.mkdtempSync(path.join(os.tmpdir(), 'vantage-mac-sign-'))"));
  assert.ok(signMacAdHocSource.includes("run('ditto', [outputAppPath, appPath])"));
  assert.ok(signMacAdHocSource.includes("run('ditto', [appPath, outputAppPath])"));
  assert.ok(signMacAdHocSource.includes('codesignPath'));
  assert.ok(signMacAdHocSource.includes('codesignPathWithShell'));
  assert.ok(signMacAdHocSource.includes('codesignTopLevelApp'));
  assert.ok(signMacAdHocSource.includes('AD_HOC_MAIN_ENTITLEMENTS'));
  assert.ok(signMacAdHocSource.includes('collectSignBlockingAttributeTargets'));
  assert.ok(signMacAdHocSource.includes("baseName.startsWith(`${signingOptions.productName || 'Vantage'} Helper`)"));
  assert.ok(signMacAdHocSource.includes("productName: path.basename(appPath, '.app')"));
  assert.ok(signMacAdHocSource.includes("baseName === 'VantageBackend'"));
  assert.ok(signMacAdHocSource.includes('com.apple.security.cs.disable-library-validation'));
  assert.ok(signMacAdHocSource.includes("run('xattr', ['-c', ...batch])"));
  assert.ok(!signMacAdHocSource.includes("['-cr'"));
  assert.ok(signMacAdHocSource.includes("'--strict'"));
  assert.ok(signMacAdHocSource.includes('BOUNDED_COMMAND_RUNNER'));
  assert.ok(signMacAdHocSource.includes('timeout: COMMAND_BRIDGE_TIMEOUT_MS'));
  assert.ok(signMacAdHocSource.includes('maxBuffer: COMMAND_BRIDGE_MAX_BUFFER_BYTES'));
  assert.ok(signMacAdHocSource.includes('redactSensitiveText'));
  assert.ok(signMacAdHocSource.includes("['--verify', '--deep', '--strict', '--verbose=2', outputAppPath]"));
  const finalCopyIndex = signMacAdHocSource.indexOf("run('ditto', [appPath, outputAppPath])");
  const finalVerifyIndex = signMacAdHocSource.indexOf(
    "run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', outputAppPath])",
  );
  assert.ok(finalCopyIndex >= 0 && finalVerifyIndex > finalCopyIndex);
  assert.ok(signMacAdHocSource.includes('fs.rmSync(outputAppPath, { recursive: true, force: true })'));
});

test('macOS packaging hook excludes symlinks from xattr command targets', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'vantage-xattr-targets-'));
  const appPath = path.join(root, 'Vantage.app');
  const contentsPath = path.join(appPath, 'Contents');
  const externalPath = path.join(root, 'external');
  const externalLink = path.join(contentsPath, 'external-link');
  mkdirSync(contentsPath, { recursive: true });
  mkdirSync(externalPath);
  writeFileSync(path.join(contentsPath, 'Info.plist'), 'plist', 'utf8');
  writeFileSync(path.join(externalPath, 'sentinel'), 'do-not-touch', 'utf8');
  try {
    symlinkSync(externalPath, externalLink, 'dir');
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    if (error?.code === 'EPERM') {
      t.skip('creating a directory symlink is not permitted on this host');
      return;
    }
    throw error;
  }

  try {
    const signMacAdHoc = require('./scripts/sign-mac-ad-hoc.cjs');
    const targets = signMacAdHoc._testing.collectSignBlockingAttributeTargets(appPath);
    assert.ok(targets.includes(appPath));
    assert.ok(targets.includes(contentsPath));
    assert.ok(targets.includes(path.join(contentsPath, 'Info.plist')));
    assert.ok(!targets.includes(externalLink));
    assert.ok(!targets.some((target) => target.startsWith(externalPath)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('macOS packaging hook rejects hard links before xattr cleanup', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vantage-xattr-hardlink-'));
  const appPath = path.join(root, 'Vantage.app');
  const contentsPath = path.join(appPath, 'Contents');
  const externalPath = path.join(root, 'external-sentinel');
  mkdirSync(contentsPath, { recursive: true });
  writeFileSync(externalPath, 'do-not-touch', 'utf8');
  linkSync(externalPath, path.join(contentsPath, 'linked-sentinel'));

  try {
    const signMacAdHoc = require('./scripts/sign-mac-ad-hoc.cjs');
    assert.throws(
      () => signMacAdHoc._testing.collectSignBlockingAttributeTargets(appPath),
      /hard-linked file/,
    );
    assert.equal(readFileSync(externalPath, 'utf8'), 'do-not-touch');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('build version script bumps patch and writes build metadata', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vantage-version-'));
  const packagePath = path.join(root, 'package.json');
  const lockPath = path.join(root, 'package-lock.json');
  const buildInfoPath = path.join(root, 'build-info.json');
  writeFileSync(packagePath, JSON.stringify({ name: 'vantage', version: '1.0.0' }, null, 2), 'utf8');
  writeFileSync(
    lockPath,
    JSON.stringify({
      name: 'vantage',
      version: '1.0.0',
      packages: {
        '': {
          name: 'vantage',
          version: '1.0.0',
        },
      },
    }, null, 2),
    'utf8',
  );

  const { prepareBuildVersion } = await import('./scripts/prepare-build-version.mjs');
  const result = prepareBuildVersion({
    webappRoot: root,
    now: new Date('2026-05-03T12:00:00+08:00'),
    commit: 'abcdef1',
  });

  assert.equal(result.version, '1.0.1');
  assert.equal(JSON.parse(readFileSync(packagePath, 'utf8')).version, '1.0.1');
  assert.equal(JSON.parse(readFileSync(lockPath, 'utf8')).version, '1.0.1');
  assert.equal(JSON.parse(readFileSync(lockPath, 'utf8')).packages[''].version, '1.0.1');
  assert.deepEqual(JSON.parse(readFileSync(buildInfoPath, 'utf8')), {
    version: '1.0.1',
    build_date: '2026-05-03T04:00:00.000Z',
    build_commit: 'abcdef1+dirty',
  });
  assert.equal(result.bumped, true);
});

test('build version script runs from the CLI on Windows-style relative paths', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vantage-version-cli-'));
  const packagePath = path.join(root, 'package.json');
  const buildInfoPath = path.join(root, 'build-info.json');
  writeFileSync(packagePath, JSON.stringify({ name: 'vantage', version: '2.3.4' }, null, 2), 'utf8');
  const scriptPath = process.platform === 'win32'
    ? 'scripts\\prepare-build-version.mjs'
    : 'scripts/prepare-build-version.mjs';

  const output = execFileSync(
    process.execPath,
    [scriptPath, '--webapp-root', root],
    { cwd: new URL('.', import.meta.url), encoding: 'utf8' },
  );

  assert.match(output, /Prepared Vantage build 2\.3\.5/);
  assert.equal(JSON.parse(readFileSync(packagePath, 'utf8')).version, '2.3.5');
  assert.equal(JSON.parse(readFileSync(buildInfoPath, 'utf8')).version, '2.3.5');
});

test('build version script auto mode refreshes build metadata without bumping clean versions', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vantage-version-auto-clean-'));
  const packagePath = path.join(root, 'package.json');
  const lockPath = path.join(root, 'package-lock.json');
  const buildInfoPath = path.join(root, 'build-info.json');
  const packagePayload = { name: 'vantage', version: '3.4.5' };
  const buildInfoPayload = {
    version: '3.4.5',
    build_date: '2026-05-03T04:00:00.000Z',
    build_commit: 'clean123',
  };
  writeFileSync(packagePath, JSON.stringify(packagePayload, null, 2), 'utf8');
  writeFileSync(lockPath, JSON.stringify({ name: 'vantage', version: '3.4.5', packages: { '': packagePayload } }, null, 2), 'utf8');
  writeFileSync(buildInfoPath, JSON.stringify(buildInfoPayload, null, 2), 'utf8');

  const { prepareBuildVersion } = await import('./scripts/prepare-build-version.mjs');
  const result = prepareBuildVersion({
    webappRoot: root,
    mode: 'auto',
    now: new Date('2026-05-04T12:00:00+08:00'),
    commit: 'ignored999',
    gitClean: true,
  });

  assert.equal(result.bumped, false);
  assert.equal(result.version, '3.4.5');
  assert.equal(JSON.parse(readFileSync(packagePath, 'utf8')).version, '3.4.5');
  assert.equal(JSON.parse(readFileSync(lockPath, 'utf8')).version, '3.4.5');
  assert.deepEqual(JSON.parse(readFileSync(buildInfoPath, 'utf8')), {
    version: '3.4.5',
    build_date: '2026-05-04T04:00:00.000Z',
    build_commit: 'ignored999',
  });
});

test('build version script auto mode bumps when tracked changes are present', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vantage-version-auto-dirty-'));
  const packagePath = path.join(root, 'package.json');
  const buildInfoPath = path.join(root, 'build-info.json');
  writeFileSync(packagePath, JSON.stringify({ name: 'vantage', version: '4.0.0' }, null, 2), 'utf8');

  const { prepareBuildVersion } = await import('./scripts/prepare-build-version.mjs');
  const result = prepareBuildVersion({
    webappRoot: root,
    mode: 'auto',
    now: new Date('2026-05-03T12:00:00+08:00'),
    commit: 'dirty123',
    gitClean: false,
  });

  assert.equal(result.bumped, true);
  assert.equal(JSON.parse(readFileSync(packagePath, 'utf8')).version, '4.0.1');
  assert.equal(JSON.parse(readFileSync(buildInfoPath, 'utf8')).version, '4.0.1');
  assert.equal(JSON.parse(readFileSync(buildInfoPath, 'utf8')).build_commit, 'dirty123+dirty');
});

test('build version script auto mode does not bump twice for the same dirty commit', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'vantage-version-auto-repeat-'));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.0.69' }));
  writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({
    version: '1.0.69',
    packages: { '': { version: '1.0.69' } },
  }));
  writeFileSync(path.join(root, 'build-info.json'), JSON.stringify({
    version: '1.0.69',
    build_date: '2026-08-13T00:00:00.000Z',
    build_commit: 'abc1234+dirty',
  }));

  const { prepareBuildVersion } = await import('./scripts/prepare-build-version.mjs');
  const result = prepareBuildVersion({
    webappRoot: root,
    mode: 'auto',
    commit: 'abc1234',
    gitClean: false,
    now: new Date('2026-08-14T00:00:00.000Z'),
  });

  assert.equal(result.version, '1.0.69');
  assert.equal(result.bumped, false);
});

test('RUN.bat prepares build version in auto mode but does not commit automatically', () => {
  assert.ok(runBatSource.includes('prepare-build-version.mjs --mode auto'));
  assert.equal(/git\s+commit/i.test(runBatSource), false);
});
