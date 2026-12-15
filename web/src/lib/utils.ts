import { clsx, type ClassValue } from 'clsx'

/** Class names for the app's own CSS classes. Plain clsx: tailwind-merge is 25 kB the main bundle never needed. */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}
