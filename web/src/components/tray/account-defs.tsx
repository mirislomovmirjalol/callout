import { lazy, Suspense, type ComponentType } from 'react'
import type { StepDef } from '@/components/tray/step-types'

type Name = 'signin' | 'account' | 'profile' | 'devices' | 'friends' | 'squad' | 'squadinvite'
const chunk = () => import('@/components/tray/account-steps')
/** Warm the account pages when the browser is idle and an account exists. */
export const warmAccount = () => void chunk()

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

const def = (title: string, name: Name, extra?: Partial<StepDef>): StepDef => ({ title: () => title, Body: page(name), ...extra })

export const ACCOUNT_STEPS: Record<Name, StepDef> = {
  signin: def('Sign in', 'signin'),
  account: def('', 'account', { aria: () => 'Account' }),
  profile: def('Name and look', 'profile'),
  devices: def('Devices', 'devices'),
  friends: def('Friends', 'friends'),
  squad: def('Squad', 'squad'),
  squadinvite: def('Invite', 'squadinvite'),
}
