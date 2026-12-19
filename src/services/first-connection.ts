import { enhanceProfiles, getProfiles, importProfile } from './cmds'
import { mutate } from './mutate'
import { revalidateQueries } from './query-client'

export const firstConnectionProfileKey = 'initial-connection-profile'
export const firstImportPending = ':importing'

export async function connectFirstSubscription(
  source: { url: string } | { profile: string },
  onImported: (profile: string) => void,
  connect: (profile: string) => Promise<unknown>,
  onImportStarting: () => void,
) {
  const profile =
    'url' in source
      ? (
          await mutate(
            async () => {
              const profiles = await getProfiles()
              if (
                profiles.current ||
                profiles.items?.some(
                  (item) => item.type === 'remote' || item.type === 'local',
                )
              ) {
                await revalidateQueries([['getProfiles']])
                throw new Error('已有订阅，请确认当前订阅后连接。')
              }
              onImportStarting()
              await importProfile(source.url)
              const imported = (await getProfiles()).current
              if (!imported)
                throw new Error(
                  '未能选中刚导入的订阅，请打开订阅管理检查配置。',
                )
              onImported(imported)
              return imported
            },
            {
              id: 'import-profile',
              errorNotice: false,
              revalidate: [['getProfiles']],
            },
          )
        ).value
      : source.profile

  await validateFirstProfile(profile)
  await connect(profile)
}

export async function validateFirstProfile(profile: string) {
  const assertCurrentProfile = async () => {
    if ((await getProfiles()).current !== profile) {
      throw new Error('当前订阅已变更，请确认正在使用的订阅后连接。')
    }
  }

  await assertCurrentProfile()
  const result = await mutate(enhanceProfiles, {
    id: 'enhance-profiles',
    errorNotice: false,
  })
  if (!result.value) {
    throw new Error('订阅配置暂未生效。请重试，或打开订阅管理检查配置。')
  }
  await assertCurrentProfile()
}

// Import failures can include the full subscription URL and access token.
export function subscriptionImportError(detail: string) {
  if (/401|403|unauthorized|forbidden/i.test(detail))
    return '服务商拒绝了请求，请确认订阅链接有效且未过期。'
  if (/timeout|timed out|超时/i.test(detail))
    return '连接订阅服务器超时，请检查网络后重试。'
  if (/tls|certificate|证书/i.test(detail))
    return '无法与订阅服务器建立安全连接，请检查链接或联系服务商。'
  if (/invalid yaml|parse yaml|格式错误/i.test(detail))
    return '无法读取订阅配置，请确认使用的是 Clash 订阅链接。'
  if (detail.startsWith('已有订阅')) return '已有订阅，请确认当前订阅后连接。'
  if (detail.startsWith('未能选中'))
    return '未能选中刚导入的订阅，请打开订阅管理检查配置。'
  if (detail.startsWith('当前订阅已变更'))
    return '当前订阅已变更，请确认正在使用的订阅后连接。'
  if (detail.startsWith('订阅配置暂未生效'))
    return '订阅配置暂未生效。请重试，或打开订阅管理检查配置。'
  return '未能完成导入或连接，请检查订阅链接和网络后重试。'
}
