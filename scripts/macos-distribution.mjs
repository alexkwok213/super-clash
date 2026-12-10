import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

export function resolveMacReleaseIdentity(env = process.env) {
  const identities = execFileSync(
    'security',
    ['find-identity', '-v', '-p', 'codesigning'],
    { encoding: 'utf8' },
  )
  const developerIds = [
    ...identities.matchAll(
      /^\s*\d+\) ([A-F0-9]{40}) "(Developer ID Application: [^"]+)"\s*$/gm,
    ),
  ]
  const requested = env.APPLE_SIGNING_IDENTITY
  const matches = requested
    ? developerIds.filter(
        ([, hash, name]) =>
          requested === name || requested.toUpperCase() === hash,
      )
    : developerIds
  if (matches.length !== 1) {
    throw new Error(
      'Install a valid Developer ID Application identity in Keychain and select it with APPLE_SIGNING_IDENTITY if needed',
    )
  }
  const hasAppleId = env.APPLE_ID && env.APPLE_PASSWORD && env.APPLE_TEAM_ID
  const hasApiKey =
    env.APPLE_API_KEY && env.APPLE_API_ISSUER && env.APPLE_API_KEY_PATH
  if (!hasAppleId && !hasApiKey) {
    throw new Error(
      'Configure Apple notarization credentials before packaging a macOS release',
    )
  }
  return matches[0][2]
}

export function verifyMacApp(app) {
  execFileSync(
    'codesign',
    [
      '--verify',
      '--deep',
      '--strict',
      '-R=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
      app,
    ],
    { stdio: 'inherit' },
  )
  execFileSync('xcrun', ['stapler', 'validate', app], { stdio: 'inherit' })
}

export async function verifyMacArtifacts(dmg, updateBundle, productName) {
  execFileSync('hdiutil', ['verify', dmg], { stdio: 'inherit' })
  const scratch = await mkdtemp(path.join(tmpdir(), 'super-clash-release-'))
  const mount = path.join(scratch, 'dmg')
  try {
    await mkdir(mount)
    execFileSync('hdiutil', [
      'attach',
      dmg,
      '-readonly',
      '-nobrowse',
      '-mountpoint',
      mount,
    ])
    try {
      verifyMacApp(path.join(mount, `${productName}.app`))
    } finally {
      execFileSync('hdiutil', ['detach', mount], { stdio: 'inherit' })
    }
    execFileSync('tar', ['-xzf', updateBundle, '-C', scratch])
    verifyMacApp(path.join(scratch, `${productName}.app`))
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
