// Set the saved preference before the browser paints or React mounts.
try {
  if (localStorage.getItem('rally.theme') === 'light') {
    document.documentElement.dataset.theme = 'light'
    document.querySelector('meta[name="theme-color"]').content = '#ffffff'
    document.querySelector('meta[name="color-scheme"]').content = 'light'
  }
} catch {
  // Storage may be disabled. Keep the dark default declared in the document.
}
