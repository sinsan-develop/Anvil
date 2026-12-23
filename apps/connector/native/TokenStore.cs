using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

// ChatGPT 갱신용 토큰 전용. 서명 키 도우미(ProtectedStore)와 따로 둔다. 키는 여기서 읽을 수 없고, 그쪽에는 꺼내기 기능이 없다.
// Windows 계정 암호화라서 다른 계정은 막지만 같은 계정으로 도는 프로그램은 막지 못한다.
internal static class TokenStore {
 static readonly JavaScriptSerializer Json=new JavaScriptSerializer{MaxJsonLength=32768,RecursionLimit=4};
 static readonly UTF8Encoding Utf8=new UTF8Encoding(false,true);
 static readonly byte[] Entropy=Utf8.GetBytes("ANVIL-V3:CHATGPT-LOGIN");
 static string Current,Next;
 static int Main(string[] args){
  Console.OutputEncoding=Utf8;
  try{
   if(args.Length!=1)throw new Exception();string root=Path.GetFullPath(args[0]);CheckPath(root,true);Current=Path.Combine(root,"chatgpt.login");Next=Path.Combine(root,"chatgpt.login.new");
   char[] chars=new char[32769];int count=0,n;while(count<chars.Length&&(n=Console.In.Read(chars,count,chars.Length-count))>0)count+=n;if(count>32768)throw new Exception();
   var request=Json.Deserialize<Dictionary<string,object>>(new string(chars,0,count));Array.Clear(chars,0,chars.Length);
   Console.Out.Write(Json.Serialize(new{ok=true,data=Run(request)}));return 0;
  }catch{Console.Out.Write("{\"ok\":false,\"error\":\"TOKEN_STORE_FAILED\"}");return 1;}
 }
 static object Run(Dictionary<string,object> r){
  string op=Text(r,"operation");
  if(op=="SAVE"){
   Exact(r,"operation,login");var login=r["login"] as Dictionary<string,object>;Check(login);byte[] bytes=Utf8.GetBytes(Json.Serialize(login));
   try{
    Recover();byte[] encrypted=ProtectedData.Protect(bytes,Entropy,DataProtectionScope.CurrentUser);
    using(var file=new FileStream(Next,FileMode.CreateNew,FileAccess.Write,FileShare.None)){file.Write(encrypted,0,encrypted.Length);file.Flush(true);}
    // 새 것을 읽어 본 뒤에만 이전 것을 바꾼다.
    if(Read(Next)==null)throw new Exception();Promote();return new{saved=true};
   }finally{Array.Clear(bytes,0,bytes.Length);}
  }
  Exact(r,"operation");
  if(op=="LOAD"){Recover();if(!File.Exists(Current))return new{login=(object)null};var login=Read(Current);if(login==null)throw new Exception();return new{login=login};}
  if(op=="DELETE"){foreach(string path in new[]{Next,Current})if(File.Exists(path)){CheckPath(path,false);File.Delete(path);}return new{deleted=!File.Exists(Current)&&!File.Exists(Next)};}
  throw new Exception();
 }
 // 저장하다 꺼졌으면 새 파일이 남는다. 온전하면 그것이 최신이고(이전 토큰은 이미 쓸 수 없다), 깨졌으면 버린다.
 static void Recover(){if(!File.Exists(Next))return;if(Read(Next)!=null)Promote();else File.Delete(Next);}
 static void Promote(){if(File.Exists(Current)){CheckPath(Current,false);File.Replace(Next,Current,null);}else File.Move(Next,Current);}
 static Dictionary<string,object> Read(string path){
  CheckPath(path,false);byte[] raw=File.ReadAllBytes(path);if(raw.Length<1||raw.Length>32768)return null;byte[] bytes;
  try{bytes=ProtectedData.Unprotect(raw,Entropy,DataProtectionScope.CurrentUser);}catch(CryptographicException){return null;}
  try{var login=Json.Deserialize<Dictionary<string,object>>(Utf8.GetString(bytes));Check(login);return login;}catch{return null;}finally{Array.Clear(bytes,0,bytes.Length);}
 }
 static void Check(Dictionary<string,object> v){
  Exact(v,"schemaVersion,clientId,hostId,subject,scope,refreshToken");if(!(v["schemaVersion"] is int)||(int)v["schemaVersion"]!=1)throw new Exception();
  Match(v,"clientId",@"\A[A-Za-z0-9_-]{1,200}\z");Match(v,"hostId",@"\Aurn:uuid:[0-9a-f-]{36}\z");Match(v,"subject",@"\A[!-~]{1,500}\z");Match(v,"scope",@"\A[!-~]+( [!-~]+){0,40}\z");Match(v,"refreshToken",@"\A[A-Za-z0-9._~+/=-]{1,8192}\z");
 }
 static void Match(Dictionary<string,object> v,string key,string pattern){if(!Regex.IsMatch(Text(v,key),pattern,RegexOptions.CultureInvariant))throw new Exception();}
 static void CheckPath(string path,bool directory){string current=path;while(current!=null){var a=File.GetAttributes(current);if((a&FileAttributes.ReparsePoint)!=0||current==path&&((a&FileAttributes.Directory)!=0)!=directory)throw new Exception();current=Path.GetDirectoryName(current);}}
 static void Exact(Dictionary<string,object> v,string keys){if(v==null||!v.Keys.OrderBy(k=>k,StringComparer.Ordinal).SequenceEqual(keys.Split(',').OrderBy(k=>k,StringComparer.Ordinal)))throw new Exception();}
 static string Text(Dictionary<string,object> v,string key){object data;if(!v.TryGetValue(key,out data)||!(data is string))throw new Exception();return (string)data;}
}
