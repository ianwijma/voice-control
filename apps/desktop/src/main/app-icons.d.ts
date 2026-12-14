// The project icon as PNG data URLs, by pixel size. Built by the `app-icons` plugin in electron.vite.config.ts.
declare module 'virtual:app-icons' {
  const icons: Record<16 | 32 | 48 | 256, string>
  export default icons
}
