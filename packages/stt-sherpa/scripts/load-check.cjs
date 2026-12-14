// Risk spike: load sherpa-onnx-node inside Electron main (no windows). Run: pnpm --filter @pva/stt-sherpa load-check
const { app } = require('electron')

app.whenReady().then(() => {
  let code = 0
  try {
    const sherpa = require('sherpa-onnx-node')
    console.log(`electron=${process.versions.electron} node=${process.versions.node} abi=${process.versions.modules}`)
    console.log(`sherpa-onnx-node version=${sherpa.version} gitSha1=${sherpa.gitSha1}`)
    console.log(`sherpa-onnx-node keys=${Object.keys(sherpa).join(',')}`)
    console.log('SHERPA_LOAD_OK')
  } catch (e) {
    console.error('SHERPA_LOAD_FAIL', e)
    code = 1
  }
  app.exit(code)
})
