import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const runnerScript = workflow.match(/- name: Prepare deployment image archive\n[\s\S]*?run: \|\n([\s\S]*?)(?=\n {6}- name:)/)[1]
  .split('\n').map((line) => line.slice(10)).join('\n')
  .replaceAll('${{ github.repository }}', 'DarthVauban/baner-grid-builder')
  .replaceAll('${{ github.sha }}', 'a'.repeat(40));
const lockScript = workflow.match(/^ {12}exec 9>"\$XDG_RUNTIME_DIR\/mt-workspace-deploy\.lock"\n[\s\S]*?(?=\n\n {12}REPOSITORY=)/m)[0]
  .split('\n').map((line) => line.slice(12)).join('\n');
const loadScript = workflow.match(/^ {12}sha256sum --check deployment-image\.tar\.gz\.sha256\n[\s\S]*?(?=^ {12}docker compose config --quiet)/m)[0]
  .split('\n').map((line) => line.slice(12)).join('\n');
const shell = process.platform === 'win32'
  ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe')
  : 'bash';
const image = `ghcr.io/darthvauban/baner-grid-builder:sha-${'a'.repeat(40)}`;
const copyCall = `skopeo --override-os linux --override-arch amd64 copy --src-authfile registry-auth/config.json docker://${image} docker-archive:deployment-image.tar:${image}`;
const lockCall = 'flock -w 600 9';
const loadCall = 'docker load --input deployment-image.tar.gz';
const archiveContents = 'complete Docker archive fixture';

function withTransfer(run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'mt-deploy-image-test-'));
  const runner = path.join(directory, 'runner');
  const server = path.join(directory, 'server');
  mkdirSync(runner);
  mkdirSync(server);
  function execute(cwd, script, { copyFailures = 0, loadStatus = 0, lockStatus = 0, platform = 'linux/amd64' } = {}) {
    const callsFile = path.join(cwd, 'calls');
    writeFileSync(callsFile, '');
    const result = spawnSync(shell, ['-c', `
      set -euo pipefail
      copy_attempt=0
      sleep() { printf 'sleep %s\\n' "$*" >> "$TEST_CALLS_FILE"; }
      flock() {
        printf 'flock %s\\n' "$*" >> "$TEST_CALLS_FILE"
        return "$TEST_LOCK_STATUS"
      }
      skopeo() {
        printf 'skopeo %s\\n' "$*" >> "$TEST_CALLS_FILE"
        [ ! -e deployment-image.tar ] || return 2
        copy_attempt=$((copy_attempt + 1))
        if [ "$copy_attempt" -le "$TEST_COPY_FAILURES" ]; then
          printf 'partial registry copy' > deployment-image.tar
          return 1
        fi
        printf '%s' "$TEST_ARCHIVE_CONTENTS" > deployment-image.tar
      }
      docker() {
        printf 'docker %s\\n' "$*" >> "$TEST_CALLS_FILE"
        case "$1" in
          load)
            [ "$TEST_LOAD_STATUS" -eq 0 ] || return "$TEST_LOAD_STATUS"
            gzip -dc "$3" > loaded-image
            ;;
          image)
            case "$5" in
              '{{.Os}}/{{.Architecture}}') printf '%s\\n' "$TEST_PLATFORM" ;;
              '{{.Id}}') printf 'sha256:test-image\\n' ;;
              *) return 2 ;;
            esac
            ;;
          *) return 2 ;;
        esac
      }
      ${script}
    `], {
      cwd, encoding: 'utf8', timeout: 10_000,
      env: {
        ...process.env, DOCKER_CONFIG: 'registry-auth', TEST_CALLS_FILE: callsFile.replaceAll('\\', '/'),
        XDG_RUNTIME_DIR: directory.replaceAll('\\', '/'), TEST_LOCK_STATUS: String(lockStatus),
        TEST_COPY_FAILURES: String(copyFailures), TEST_LOAD_STATUS: String(loadStatus),
        TEST_PLATFORM: platform, TEST_ARCHIVE_CONTENTS: archiveContents
      }
    });
    assert.ifError(result.error);
    return { ...result, calls: readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean) };
  }
  const prepare = (options) => execute(runner, runnerScript, options);
  const load = (options) => execute(server, `IMAGE='${image}'\n${lockScript}\n${loadScript}`, options);
  function transfer() {
    for (const file of ['deployment-image.tar.gz', 'deployment-image.tar.gz.sha256']) {
      copyFileSync(path.join(runner, file), path.join(server, file));
    }
  }
  try { run({ runner, server, prepare, transfer, load }); }
  finally {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  }
}

test('runner retries registry downloads and server loads the transferred archive without contacting GHCR', () => {
  withTransfer(({ runner, server, prepare, transfer, load }) => {
    const prepared = prepare({ copyFailures: 2 });
    assert.equal(prepared.status, 0, prepared.stderr);
    assert.deepEqual(prepared.calls, [copyCall, 'sleep 10', copyCall, 'sleep 20', copyCall,
      loadCall, `docker image inspect ${image} --format {{.Os}}/{{.Architecture}}`]);
    assert.equal(readFileSync(path.join(runner, 'loaded-image'), 'utf8'), archiveContents);
    transfer();
    const loaded = load();
    assert.equal(loaded.status, 0, loaded.stderr);
    assert.equal(readFileSync(path.join(server, 'loaded-image'), 'utf8'), archiveContents);
    assert.deepEqual(loaded.calls, [lockCall, loadCall, `docker image inspect ${image} --format {{.Id}}`]);
    assert.equal(existsSync(path.join(server, 'deployment-image.tar.gz')), false);
    assert.equal(existsSync(path.join(server, 'deployment-image.tar.gz.sha256')), false);
  });
});

test('failed registry downloads stop archive preparation after three attempts', () => {
  withTransfer(({ runner, prepare }) => {
    const result = prepare({ copyFailures: 3 });
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.calls, [copyCall, 'sleep 10', copyCall, 'sleep 20', copyCall]);
    assert.match(result.stderr, /archive copy failed after 3 attempts/);
    for (const file of ['deployment-image.tar', 'deployment-image.tar.gz', 'deployment-image.tar.gz.sha256']) {
      assert.equal(existsSync(path.join(runner, file)), false);
    }
  });
});

test('unloadable archives and wrong image platforms stop before creating a transferable checksum', () => {
  for (const options of [{ loadStatus: 2 }, { platform: 'linux/arm64' }]) {
    withTransfer(({ runner, prepare }) => {
      const result = prepare(options);
      assert.notEqual(result.status, 0);
      assert.equal(result.calls[1], loadCall);
      assert.equal(existsSync(path.join(runner, 'deployment-image.tar.gz.sha256')), false);
    });
  }
});

test('corrupted image delivery fails verification before Docker can load or replace anything', () => {
  withTransfer(({ server, prepare, transfer, load }) => {
    const prepared = prepare();
    assert.equal(prepared.status, 0, prepared.stderr);
    transfer();
    writeFileSync(path.join(server, 'deployment-image.tar.gz'), 'truncated image');
    const result = load();
    assert.notEqual(result.status, 0);
    assert.deepEqual(result.calls, [lockCall]);
    assert.equal(existsSync(path.join(server, 'loaded-image')), false);
  });
});

test('a busy shared deployment lock prevents loading an image or consuming the transferred archive', () => {
  withTransfer(({ server, prepare, transfer, load }) => {
    const prepared = prepare();
    assert.equal(prepared.status, 0, prepared.stderr);
    transfer();
    const result = load({ lockStatus: 1 });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Could not acquire the shared workspace deployment lock/);
    assert.deepEqual(result.calls, [lockCall]);
    assert.equal(existsSync(path.join(server, 'loaded-image')), false);
    assert.equal(existsSync(path.join(server, 'deployment-image.tar.gz')), true);
    assert.equal(existsSync(path.join(server, 'deployment-image.tar.gz.sha256')), true);
  });
});
