// Each workflow keeps its existing, explicit confirmation for a new request.
// The local action is separate and cannot fall back to sending a prompt.
export function reuseNote(state) {
  if (!state?.enabled) return '';
  return (state.available ? '已找到相同资料和要求的建议，复用无需再次调用模型。' :
    '通过检查的建议可在本机复用 14 天。') + '可在「产品资料中心」关闭或清除。';
}
