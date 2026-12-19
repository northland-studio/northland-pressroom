/**
 * ws 的可选原生依赖 bufferutil 的纯 JS 兜底实现。
 *
 * ws 8.x 把 bufferutil / utf-8-validate 声明为可选 peerDependency；未安装时
 * Vite 的 SSR 构建会生成一个「导入即抛错」的占位模块，导致开发态主进程启动失败。
 * 这里提供等价的纯 JS 实现，mask / unmask 语义与原生版本一致。
 */
function mask(source, maskBytes, output, offset, length) {
  for (let index = 0; index < length; index += 1) {
    output[offset + index] = source[index] ^ maskBytes[index & 3]
  }
  return output
}

function unmask(buffer, maskBytes) {
  for (let index = 0; index < buffer.length; index += 1) {
    buffer[index] ^= maskBytes[index & 3]
  }
  return buffer
}

module.exports = { mask, unmask }
