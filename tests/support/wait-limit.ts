/**
 * 화면·비동기 상태를 기다리는 한도다. 반복 횟수는 PC가 바쁘면 너무 빨리 소진되므로 실제 경과 시간으로 센다.
 * 시험이 performance.now나 Date를 바꿔도 영향받지 않게 process.hrtime을 쓴다.
 */
export function waitLimit(milliseconds = 10_000): () => boolean {
  const end = process.hrtime.bigint() + BigInt(milliseconds) * 1_000_000n;
  return () => process.hrtime.bigint() < end;
}
