export const PUBLIC_HOST: string =
  (import.meta.env.VITE_PUBLIC_HOST as string | undefined) ??
  'localhost:8080';
