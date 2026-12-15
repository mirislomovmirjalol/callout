import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** For the shadcn pieces (ui/button, ui/input), whose Tailwind utilities need conflicts resolved. Only loaded with them. */
export function cnMerge(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
