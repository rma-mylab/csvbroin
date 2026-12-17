// Pure projection for a finished input-only trial. Callers must wait until
// the panel has ended the run; this helper never controls execution.
export const batchResultLabels = Object.freeze({
  pending: '未処理',
  'input-verified': '照合済み（登録なし）',
  'failed-before-effect': '未実行のまま停止',
  partial: '一部照合済み・再送不可',
  unknown: '結果不明・再送不可',
});

export function serializeBatchResults(numbers, states) {
  if (!Array.isArray(numbers) || !Array.isArray(states) ||
      !numbers.length || numbers.length > 20 || numbers.length !== states.length) return null;
  const lines = ['行番号,結果'];
  let previous = 0;
  for (let i = 0; i < numbers.length; i++) {
    const number = numbers[i], state = states[i];
    if (!Number.isSafeInteger(number) || number <= previous ||
        typeof state !== 'string' || !Object.hasOwn(batchResultLabels, state)) return null;
    lines.push(number + ',' + batchResultLabels[state]);
    previous = number;
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
