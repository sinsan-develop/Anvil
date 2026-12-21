import test from 'node:test';

/**
 * PowerShell·Git Bash·Windows 경로가 있어야만 의미가 있는 시험이다.
 * 다른 OS에서는 실패로 섞지 않고 이유와 함께 건너뛴다. Windows에서는 원래 시험을 그대로 실행한다.
 */
export const windowsTest: typeof test = process.platform === 'win32' ? test
  : ((name: string) => test(name, { skip: 'Windows 전용 시험(PowerShell·Git Bash·Windows 경로 필요)' }, () => {})) as unknown as typeof test;
