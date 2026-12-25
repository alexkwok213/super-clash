/**
 * CLI tool to update version numbers in package.json, src-tauri/Cargo.toml, Cargo.lock, and src-tauri/tauri.conf.json.
 *
 * Usage:
 *   pnpm release-version <version>
 *
 * <version> can be:
 *   - A full semver version (e.g., 1.2.3, v1.2.3, 1.2.3-beta, v1.2.3+build)
 *   - A tag: "alpha", "beta", "rc", "autobuild", "autobuild-latest", or "deploytest"
 *     - "alpha", "beta", "rc": Appends the tag to the current base version (e.g., 1.2.3-beta)
 *     - "autobuild": Appends a timestamped autobuild tag (e.g., 1.2.3+autobuild.2406101530)
 *     - "autobuild-latest": Appends an autobuild tag with latest Tauri commit (e.g., 1.2.3+autobuild.0614.a1b2c3d)
 *     - "deploytest": Appends a timestamped deploytest tag (e.g., 1.2.3+deploytest.2406101530)
 *
 * Examples:
 *   pnpm release-version 1.2.3
 *   pnpm release-version v1.2.3-beta
 *   pnpm release-version beta
 *   pnpm release-version autobuild
 *   pnpm release-version autobuild-latest
 *   pnpm release-version deploytest
 *
 */

import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import { program } from 'commander'
import { compareVersions } from 'compare-versions'

import {
  resolveMacReleaseIdentity,
  verifyMacArtifacts,
} from './macos-distribution.mjs'
import {
  readVersion,
  versionFiles,
  versionPatternFor,
} from './version-files.mjs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

function getGitShortCommit() {
  try {
    return git('rev-parse', '--short', 'HEAD')
  } catch {
    console.warn("[WARN]: Failed to get git short commit, fallback to 'nogit'")
    return 'nogit'
  }
}

function getLatestTauriCommit() {
  try {
    const fullHash = execFileSync(
      'bash',
      ['./scripts-workflow/get_latest_tauri_commit.bash'],
      { encoding: 'utf8' },
    ).trim()
    const shortHash = git('rev-parse', '--short', fullHash)
    console.log(`[INFO]: Latest Tauri-related commit: ${shortHash}`)
    return shortHash
  } catch (error) {
    console.warn(
      '[WARN]: Failed to get latest Tauri commit, fallback to current git short commit',
    )
    console.warn(`[WARN]: Error details: ${error.message}`)
    return getGitShortCommit()
  }
}

/** Generates `MMDD`, optionally followed by a commit, in the Asia/Shanghai timezone. */
function generateShortTimestamp(withCommit = false, useTauriCommit = false) {
  const now = new Date()

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
  })

  const parts = formatter.formatToParts(now)
  const month = parts.find((part) => part.type === 'month').value
  const day = parts.find((part) => part.type === 'day').value

  if (withCommit) {
    const gitShort = useTauriCommit
      ? getLatestTauriCommit()
      : getGitShortCommit()
    return `${month}${day}.${gitShort}`
  }
  return `${month}${day}`
}

function isValidVersion(version) {
  return /^v?\d+\.\d+\.\d+(-(alpha|beta|rc)(\.\d+)?)?(\+[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*)?$/i.test(
    version,
  )
}

function getBaseVersion(version) {
  let base = version.replace(/-(alpha|beta|rc)(\.\d+)?/i, '')
  base = base.replace(/\+[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*/g, '')
  return base
}

async function updateVersions(version) {
  // Validate every source and stage its replacement before touching the tracked files.
  const changes = []
  for (const file of versionFiles) {
    const original = await fs.readFile(file, 'utf8')
    const current = readVersion(file, original)
    const pattern = versionPatternFor(file)
    if (typeof current !== 'string' || !pattern.test(original)) {
      throw new Error(`Version field was not found in ${file}`)
    }
    if (current !== version) {
      changes.push({
        file,
        original,
        updated: original.replace(pattern, (_, prefix) => prefix + version),
        mode: (await fs.stat(file)).mode,
        temporary: `${file}.${randomUUID()}.tmp`,
      })
    }
  }

  const installed = []
  try {
    for (const change of changes) {
      await fs.writeFile(change.temporary, change.updated, { flag: 'wx' })
      await fs.chmod(change.temporary, change.mode)
    }
    for (const change of changes) {
      await fs.rename(change.temporary, change.file)
      installed.push(change)
    }
  } catch (error) {
    await Promise.all(
      installed.map(({ file, original }) => fs.writeFile(file, original)),
    )
    throw error
  } finally {
    await Promise.all(
      changes.map(({ temporary }) => fs.rm(temporary, { force: true })),
    )
  }
}

async function localMacBuild(version, currentVersion) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Pass a stable version for a local macOS release')
  }
  const tag = `super-clash-${version}`
  if (git('tag', '--list', tag)) throw new Error(`Tag ${tag} already exists`)
  if (compareVersions(version, currentVersion) < 0) {
    throw new Error(`Version ${version} is older than ${currentVersion}`)
  }
  const changelog = await fs.readFile('Changelog.md', 'utf8')
  if (changelog.match(/^## (v\S+)$/m)?.[1] !== `v${version}`) {
    throw new Error(
      `Add the current ## v${version} section to Changelog.md before packaging`,
    )
  }
  if (process.platform !== 'darwin')
    throw new Error('This build requires macOS')
  const signingKey =
    process.env.TAURI_SIGNING_PRIVATE_KEY ||
    process.env.TAURI_SIGNING_PRIVATE_KEY_PATH
  if (!signingKey)
    throw new Error('Set the macOS updater signing key before packaging')
  const signingIdentity = resolveMacReleaseIdentity()

  const config = JSON.parse(
    await fs.readFile('src-tauri/tauri.conf.json', 'utf8'),
  )
  const metadata = JSON.parse(
    execFileSync('cargo', ['metadata', '--no-deps', '--format-version', '1'], {
      encoding: 'utf8',
    }),
  )
  const directory = path.join(
    metadata.target_directory,
    'fast-release',
    'bundle',
    'dmg',
  )
  const archive = path.join(metadata.target_directory, 'releases')
  const macBundle = path.join(directory, '..', 'macos')
  const updateBundle = path.join(macBundle, `${config.productName}.app.tar.gz`)
  const macConfig = JSON.parse(
    await fs.readFile('src-tauri/tauri.macos.conf.json', 'utf8'),
  )
  const prefix = `${config.productName}_${version}_`
  const artifacts = async (folder) => {
    const files = await fs.readdir(folder).catch((error) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return files.filter(
      (file) => file.startsWith(prefix) && file.endsWith('.dmg'),
    )
  }
  for (const folder of [archive, directory]) {
    if ((await artifacts(folder)).length) {
      throw new Error(`A DMG for ${version} already exists in ${folder}`)
    }
  }

  await updateVersions(version)
  execFileSync(
    'pnpm',
    [
      'tauri',
      'build',
      '--config',
      JSON.stringify({ bundle: { createUpdaterArtifacts: true } }),
      '--',
      '--profile',
      'fast-release',
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        APPLE_SIGNING_IDENTITY: signingIdentity,
        TAURI_SIGNING_PRIVATE_KEY: signingKey,
      },
    },
  )
  const outputs = await artifacts(directory)
  if (!outputs.length)
    throw new Error(`No DMG for ${version} was generated in ${directory}`)
  const architecture = /_(aarch64|x64|x86_64)\.dmg$/.exec(outputs[0])?.[1]
  if (outputs.length !== 1 || !architecture)
    throw new Error('Expected one architecture-specific macOS installer')
  const arch = architecture === 'x64' ? 'x86_64' : architecture
  const signature = (await fs.readFile(`${updateBundle}.sig`, 'utf8')).trim()
  const [, signatureLine, trustedComment] = Buffer.from(signature, 'base64')
    .toString('utf8')
    .split(/\r?\n/)
  const [, publicKeyLine] = Buffer.from(
    macConfig.plugins.updater.pubkey,
    'base64',
  )
    .toString('utf8')
    .split(/\r?\n/)
  const keyId = (line) => Buffer.from(line, 'base64').subarray(2, 10)
  if (
    !signatureLine ||
    !publicKeyLine ||
    !keyId(signatureLine).equals(keyId(publicKeyLine)) ||
    !trustedComment?.split('\t').includes(`version:${version}`)
  ) {
    throw new Error(
      'The updater signature must match the configured macOS key and release version',
    )
  }
  const updateAsset = `Super.Clash_${version}_${arch}.app.tar.gz`
  const manifest = {
    version,
    notes: changelog.split(/^## v[^\n]+$/m)[1].trim(),
    url: `https://github.com/alexkwok213/super-clash/releases/download/${tag}/${updateAsset}`,
    signature,
  }
  await verifyMacArtifacts(
    path.join(directory, outputs[0]),
    updateBundle,
    config.productName,
  )
  await fs.mkdir(archive, { recursive: true })
  const updateDestination = path.join(archive, updateAsset)
  const manifestDestination = path.join(
    archive,
    `macos-${arch}-${version}.json`,
  )
  const manifestContent = JSON.stringify(manifest, null, 2) + '\n'
  await fs.copyFile(updateBundle, updateDestination, constants.COPYFILE_EXCL)
  await fs.writeFile(manifestDestination, manifestContent, { flag: 'wx' })
  const trackedManifest = path.join('updates', `macos-${arch}.json`)
  await fs.mkdir(path.dirname(trackedManifest), { recursive: true })
  await fs.writeFile(trackedManifest, manifestContent)
  console.log(updateDestination)
  console.log(manifestDestination)
  console.log(trackedManifest)
  for (const file of outputs) {
    const archived = path.join(archive, file)
    await fs.copyFile(
      path.join(directory, file),
      archived,
      constants.COPYFILE_EXCL,
    )
    console.log(archived)
  }
}

async function main(versionArg, { buildMacos }) {
  if (!versionArg) {
    console.error('Error: Version argument is required')
    process.exit(1)
  }

  try {
    const currentVersion = readVersion(
      'package.json',
      await fs.readFile('package.json', 'utf8'),
    )
    if (buildMacos) {
      await localMacBuild(versionArg.replace(/^v/, ''), currentVersion)
      return
    }
    let newVersion
    const validTags = [
      'alpha',
      'beta',
      'rc',
      'autobuild',
      'autobuild-latest',
      'deploytest',
    ]

    if (validTags.includes(versionArg.toLowerCase())) {
      const baseVersion = getBaseVersion(currentVersion)

      if (versionArg.toLowerCase() === 'autobuild') {
        newVersion = `${baseVersion}+autobuild.${generateShortTimestamp(true, true)}`
      } else if (versionArg.toLowerCase() === 'autobuild-latest') {
        const latestTauriCommit = getLatestTauriCommit()
        newVersion = `${baseVersion}+autobuild.${generateShortTimestamp()}.${latestTauriCommit}`
      } else if (versionArg.toLowerCase() === 'deploytest') {
        newVersion = `${baseVersion}+deploytest.${generateShortTimestamp(true, true)}`
      } else {
        newVersion = `${baseVersion}-${versionArg.toLowerCase()}`
      }
    } else {
      if (!isValidVersion(versionArg)) {
        console.error('Error: Invalid version format')
        process.exit(1)
      }
      newVersion = versionArg.replace(/^v/i, '')
    }

    console.log(`[INFO]: Updating versions to: ${newVersion}`)
    await updateVersions(newVersion)
    console.log('[SUCCESS]: All version updates completed successfully!')
  } catch (error) {
    console.error('[ERROR]: Failed to update versions:', error)
    process.exit(1)
  }
}

program
  .name('pnpm release-version')
  .description('Update project version numbers')
  .argument('<version>', 'version tag or full version')
  .option('--build-macos', 'prepare and build a new local macOS release')
  .action(main)
  .parse(process.argv)
