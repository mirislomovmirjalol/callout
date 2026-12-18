import { lazy, Suspense, type ComponentType } from 'react'
import { t } from '@/lib/i18n'
import type { StepDef } from '@/components/tray/step-types'

type Name = 'signin' | 'signin.phone' | 'account' | 'profile' | 'password' | 'devices' | 'friends' | 'squad' | 'squadinvite'
const chunk = () => import('@/components/tray/account-steps')

function page(name: Name): ComponentType {
  const Page = lazy(() => chunk().then((m) => ({ default: m.BODIES[name] as ComponentType })))
  return function AccountPage(props: object) {
    return (
      <Suspense fallback={null}>
        <Page {...props} />
      </Suspense>
    )
  }
}

const def = (title: string, name: Name, extra?: Partial<StepDef>): StepDef => ({ title: () => t(title), Body: page(name), ...extra })

export const ACCOUNT_STEPS: Record<Name, StepDef> = {
  signin: def('Sign in', 'signin', { title: (p) => (p.mode === 'up' ? t('Create account') : t('Sign in')) }),
  'signin.phone': def('Use my phone', 'signin.phone'),
  account: def('', 'account', { aria: () => t('Account') }),
  profile: def('Name and look', 'profile'),
  password: def('Password', 'password'),
  devices: def('Devices', 'devices'),
  friends: def('Friends', 'friends'),
  squad: def('Squad', 'squad'),
  squadinvite: def('Invite', 'squadinvite'),
}
