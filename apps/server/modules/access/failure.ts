/** 요청을 거절하는 이유. 저장소 코드와 떼어 두어 PC 연결 프로그램이 서버 코드를 끌어오지 않게 한다. */
export class AuthFailure extends Error {
  statusCode: number;
  constructor(code: string, status = 401) { super(code); this.statusCode = status; }
}
