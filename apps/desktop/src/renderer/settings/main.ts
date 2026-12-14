// Lane B: settings page. Stub from P1.
const out = document.getElementById('out')

void window.vc.invoke('settings:get').then((settings) => {
  if (out) out.textContent = JSON.stringify(settings, null, 2)
})
