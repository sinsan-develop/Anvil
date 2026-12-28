/** 새 PC가 공식 배포처에서 받을 파일. 해시가 같을 때만 쓴다. 버전을 올릴 때 실제 파일로 확인하고 함께 바꾼다. */
export interface SetupPackage{version:string;url:string;sha256:string;bytes:number;installedBytes:number}
/** entry는 묶음 안에서 실행 파일이 있는 곳이다. */
export const nodePackage:SetupPackage&{entry:string;executableSha256:string}={
 version:'24.22.1',url:'https://nodejs.org/dist/v24.22.1/node-v24.22.1-win-x64.zip',sha256:'d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5',bytes:37_748_064,installedBytes:100_000_000,
 entry:'node-v24.22.1-win-x64/node.exe',executableSha256:'d702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5'};
/** 서버가 확인한 Codex 버전의 배포본. 실행 파일의 해시는 서버의 실행 설정이 정한다. */
export const codexPackages:Readonly<Record<string,SetupPackage>>={
 '0.172.0':{version:'0.172.0',url:'https://releases.openai.com/codex/releases/0.172.0/codex-package-x86_64-pc-windows-msvc.tar.gz',sha256:'b723674d7caf26a3f55121a02d6cad8f3ac8ddf5860747a6edde1c904cf593af',bytes:218_274_372,installedBytes:640_000_000}};
