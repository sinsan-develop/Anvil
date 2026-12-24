export const developmentOrigin='https://localhost:3830';
/** Anvil 서버 주소. https이고 경로·계정·질의가 없는 주소만 받는다. */
export function readServerOrigin(value:unknown):string{
 try{if(typeof value==='string'&&value.length<=300){const url=new URL(value);if(url.protocol==='https:'&&url.origin===value)return value;}}catch{/* 아래에서 거절한다. */}
 throw Error('SERVER_ORIGIN_INVALID');
}
