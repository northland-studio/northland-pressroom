/**
 * ws 的可选原生依赖 utf-8-validate 的纯 JS 兜底实现。
 *
 * ws 以 `const isValidUTF8 = require('utf-8-validate')` 的方式直接调用，
 * 因此这里导出函数本身（同时挂上同名属性，兼容不同引用方式）。
 */
const decoder = new TextDecoder('utf-8', { fatal: true })

function isValidUTF8(buffer) {
  try {
    decoder.decode(buffer)
    return true
  } catch {
    return false
  }
}

module.exports = isValidUTF8
module.exports.isValidUTF8 = isValidUTF8
module.exports.default = isValidUTF8
