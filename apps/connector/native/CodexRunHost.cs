using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

// Codex를 프로세스 묶음 안에서 띄우고 살아 있는 수를 직접 센다. 권한·허가를 발급하지 않는다.
// 스스로는 아무것도 강제로 끝내지 않는다. 조종하던 프로그램이 사라져도 남은 것이 0이 될 때까지 지켜보고 결과 파일을 남긴다.
// 실행: run 결과파일 묶음이름 실행파일 해시 작업폴더 [실행 인자...]. 환경변수는 받은 그대로 자식에게 넘긴다. 토큰은 인자에 두지 않는다.
// 조회: count 묶음이름. 강제 종료: force 묶음이름 (사람이 건별로 승인한 뒤에만 부른다).
// 입력 줄: "W <한 줄>" 전달, "EOF" 자식 입력 닫기, "PROBE" 묶음 조회.
// 출력 줄: "O " 자식 출력, "E " 자식 오류 출력, "C " 이 프로그램의 관측.
internal static class CodexRunHost {
 // Windows는 콘솔 도우미(conhost)를 이 개수에 넣지 않는다.
 const uint MaxProcesses=32;const long MaxOutput=64L*1024*1024;
 static readonly Encoding Utf8=new UTF8Encoding(false,true);
 static readonly object OutputLock=new object(),InputLock=new object();
 static readonly Stopwatch Clock=new Stopwatch();
 static StreamWriter Out;static FileStream ChildInput;static IntPtr Job;static PROCESS_INFORMATION Child;
 static bool Created;static volatile bool Fault,OutputClosed;static long OutputBytes;
 [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES{public int length;public IntPtr descriptor;[MarshalAs(UnmanagedType.Bool)]public bool inherit;}
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct STARTUPINFO{public int cb;public string reserved,desktop,title;public uint x,y,xs,ys,xc,yc,fill,flags;public ushort show,reserved2;public IntPtr reservedPtr,input,output,error;}
 [StructLayout(LayoutKind.Sequential)] struct STARTUPINFOEX{public STARTUPINFO startup;public IntPtr attributes;}
 [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION{public IntPtr process,thread;public uint pid,tid;}
 [StructLayout(LayoutKind.Sequential)] struct BASIC_LIMIT{public long processTime,jobTime;public uint flags;public UIntPtr minWorking,maxWorking;public uint active;public UIntPtr affinity;public uint priority,scheduling;}
 [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS{public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes;}
 [StructLayout(LayoutKind.Sequential)] struct EXTENDED_LIMIT{public BASIC_LIMIT basic;public IO_COUNTERS io;public UIntPtr processMemory,jobMemory,peakProcessMemory,peakJobMemory;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern IntPtr CreateJobObjectW(IntPtr attributes,string name);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern IntPtr OpenJobObjectW(uint access,bool inherit,string name);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetInformationJobObject(IntPtr job,int info,ref EXTENDED_LIMIT limits,uint size);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool QueryInformationJobObject(IntPtr job,int info,IntPtr buffer,uint size,out uint returned);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool TerminateJobObject(IntPtr job,uint code);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool IsProcessInJob(IntPtr process,IntPtr job,out bool result);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,uint flags,ref UIntPtr size);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attribute,IntPtr value,UIntPtr size,IntPtr previous,IntPtr returned);
 [DllImport("kernel32.dll")]static extern void DeleteProcThreadAttributeList(IntPtr list);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool CreatePipe(out IntPtr read,out IntPtr write,ref SECURITY_ATTRIBUTES security,uint size);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetHandleInformation(IntPtr handle,uint mask,uint flags);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool CreateProcessW(string application,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr environment,string cwd,ref STARTUPINFOEX startup,out PROCESS_INFORMATION info);
 [DllImport("kernel32.dll",SetLastError=true)]static extern uint ResumeThread(IntPtr thread);
 [DllImport("kernel32.dll",SetLastError=true)]static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetProcessTimes(IntPtr process,out long created,out long exited,out long kernel,out long user);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool QueryFullProcessImageNameW(IntPtr process,uint flags,StringBuilder path,ref uint length);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetExitCodeProcess(IntPtr process,out uint code);
 [DllImport("kernel32.dll")]static extern uint WaitForSingleObject(IntPtr handle,uint ms);
 [DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr handle);
 static void Need(bool value){if(!value)throw new InvalidOperationException("RUN_HOST_UNKNOWN");}
 static void Line(string prefix,string text){lock(OutputLock){if(OutputClosed)return;try{Out.Write(prefix+" "+text+"\n");Out.Flush();}catch{OutputClosed=true;}}}
 static void Control(object value){Line("C",new JavaScriptSerializer().Serialize(value));}
 static string Quote(string value){var b=new StringBuilder("\"");int slashes=0;foreach(char c in value){if(c=='\\'){slashes++;continue;}b.Append('\\',c=='"'?slashes*2+1:slashes);b.Append(c);slashes=0;}b.Append('\\',slashes*2);return b.Append('"').ToString();}
 static uint[] Members(){
  int size=8+IntPtr.Size*128;IntPtr p=Marshal.AllocHGlobal(size);
  try{uint returned;Need(QueryInformationJobObject(Job,3,p,(uint)size,out returned));int count=Marshal.ReadInt32(p,4);Need(count>=0&&count<=128&&Marshal.ReadInt32(p)==count);return Enumerable.Range(0,count).Select(n=>(uint)Marshal.ReadIntPtr(p,8+IntPtr.Size*n).ToInt64()).ToArray();}finally{Marshal.FreeHGlobal(p);}
 }
 static object Describe(uint pid){
  string image="",started="";IntPtr h=OpenProcess(0x1000,false,pid);
  if(h!=IntPtr.Zero)try{var b=new StringBuilder(4096);uint n=4096;if(QueryFullProcessImageNameW(h,0,b,ref n))image=b.ToString();long c,x,k,u;if(GetProcessTimes(h,out c,out x,out k,out u))started=DateTime.FromFileTimeUtc(c).ToString("yyyy-MM-ddTHH:mm:ss.fffZ",CultureInfo.InvariantCulture);}finally{CloseHandle(h);}
  return new{pid=pid,image=image,startedAt=started};
 }
 static void CloseInput(){lock(InputLock){if(ChildInput!=null){try{ChildInput.Dispose();}catch{}ChildInput=null;}}}
 static void Launch(string name,string exe,string cwd,IEnumerable<string> args){
  Job=CreateJobObjectW(IntPtr.Zero,name);int error=Marshal.GetLastWin32Error();if(error==183){CloseHandle(Job);Job=IntPtr.Zero;}Need(Job!=IntPtr.Zero&&SetHandleInformation(Job,1,0));
  var limits=new EXTENDED_LIMIT{basic=new BASIC_LIMIT{flags=0x8,active=MaxProcesses}};Need(SetInformationJobObject(Job,9,ref limits,(uint)Marshal.SizeOf(typeof(EXTENDED_LIMIT))));
  IntPtr inRead=IntPtr.Zero,inWrite=IntPtr.Zero,outRead=IntPtr.Zero,outWrite=IntPtr.Zero,errRead=IntPtr.Zero,errWrite=IntPtr.Zero,list=IntPtr.Zero,handles=IntPtr.Zero,jobs=IntPtr.Zero;bool ready=false;
  try{
   var sa=new SECURITY_ATTRIBUTES{length=Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)),inherit=true};
   Need(CreatePipe(out inRead,out inWrite,ref sa,65536)&&CreatePipe(out outRead,out outWrite,ref sa,65536)&&CreatePipe(out errRead,out errWrite,ref sa,65536));
   Need(SetHandleInformation(inWrite,1,0)&&SetHandleInformation(outRead,1,0)&&SetHandleInformation(errRead,1,0));
   UIntPtr size=UIntPtr.Zero;InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size);Need(size.ToUInt64()>0&&size.ToUInt64()<65536);list=Marshal.AllocHGlobal((int)size.ToUInt64());Need(InitializeProcThreadAttributeList(list,2,0,ref size));ready=true;
   handles=Marshal.AllocHGlobal(IntPtr.Size*3);Marshal.WriteIntPtr(handles,inRead);Marshal.WriteIntPtr(handles,IntPtr.Size,outWrite);Marshal.WriteIntPtr(handles,IntPtr.Size*2,errWrite);jobs=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(jobs,Job);
   // 만들 때부터 묶음에 넣는다. 지원하지 않으면 만들지 않는다.
   Need(UpdateProcThreadAttribute(list,0,new IntPtr(0x00020002),handles,new UIntPtr((uint)(IntPtr.Size*3)),IntPtr.Zero,IntPtr.Zero));
   Need(UpdateProcThreadAttribute(list,0,new IntPtr(0x0002000D),jobs,new UIntPtr((uint)IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
   var si=new STARTUPINFOEX{startup=new STARTUPINFO{cb=Marshal.SizeOf(typeof(STARTUPINFOEX)),flags=0x100,input=inRead,output=outWrite,error=errWrite},attributes=list};
   Clock.Start();Need(CreateProcessW(exe,new StringBuilder(string.Join(" ",new[]{exe}.Concat(args).Select(Quote).ToArray())),IntPtr.Zero,IntPtr.Zero,true,0x4|0x80000|0x08000000,IntPtr.Zero,cwd,ref si,out Child));Created=true;
   bool member;Need(IsProcessInJob(Child.process,Job,out member)&&member);
   ChildInput=new FileStream(new SafeFileHandle(inWrite,true),FileAccess.Write,1,false);inWrite=IntPtr.Zero;
   var stdout=new FileStream(new SafeFileHandle(outRead,true),FileAccess.Read,4096,false);outRead=IntPtr.Zero;var stderr=new FileStream(new SafeFileHandle(errRead,true),FileAccess.Read,4096,false);errRead=IntPtr.Zero;
   Control(new{kind="READY",process=Describe(Child.pid)});Need(ResumeThread(Child.thread)==1);
   Readers=new[]{Task.Factory.StartNew(()=>Relay("O",stdout),TaskCreationOptions.LongRunning),Task.Factory.StartNew(()=>Relay("E",stderr),TaskCreationOptions.LongRunning)};
  }finally{foreach(IntPtr h in new[]{inRead,inWrite,outRead,outWrite,errRead,errWrite})if(h!=IntPtr.Zero)CloseHandle(h);if(ready)DeleteProcThreadAttributeList(list);foreach(IntPtr p in new[]{list,handles,jobs})if(p!=IntPtr.Zero)Marshal.FreeHGlobal(p);}
 }
 static Task[] Readers=new Task[0];
 static void Relay(string prefix,Stream stream){
  try{using(var reader=new StreamReader(stream,Utf8,false,65536)){string line;while((line=reader.ReadLine())!=null){if(Interlocked.Add(ref OutputBytes,line.Length)>MaxOutput){if(!Fault){Fault=true;CloseInput();}continue;}Line(prefix,line);}}}catch{Fault=true;CloseInput();}
 }
 static void Controls(){
  try{using(var input=new StreamReader(Console.OpenStandardInput(),Utf8,false,65536)){string line;while((line=input.ReadLine())!=null){
   if(line.StartsWith("W ",StringComparison.Ordinal)){byte[] raw=Utf8.GetBytes(line.Substring(2)+"\n");lock(InputLock){Need(ChildInput!=null);ChildInput.Write(raw,0,raw.Length);ChildInput.Flush();}}
   else if(line=="EOF")CloseInput();
   else if(line=="PROBE")Control(new{kind="PROBE",processes=Members().Select(Describe).ToArray()});
   else throw new InvalidOperationException();
  }}}catch{Fault=true;}
  CloseInput();
 }
 static int Existing(string mode,string name){
  // 이름이 없으면 묶음을 지켜보던 도우미도 없다. 0개라는 뜻이 아니므로 found=false로만 알린다.
  Job=OpenJobObjectW(mode=="force"?0xCu:0x4u,false,name);if(Job==IntPtr.Zero){Need(Marshal.GetLastWin32Error()==2);Control(new{kind="GROUP",found=false,processes=new object[0]});return 0;}
  try{object[] before=Members().Select(Describe).ToArray();if(mode=="force"){Need(TerminateJobObject(Job,124));for(int n=0;n<500&&Members().Length>0;n++)Thread.Sleep(20);}
   Control(new{kind="GROUP",found=true,processes=mode=="force"?Members().Select(Describe).ToArray():before});return 0;}finally{CloseHandle(Job);}
 }
 static int Main(string[] args){
  Out=new StreamWriter(Console.OpenStandardOutput(),Utf8,65536);bool ended=false;uint exit=259;
  try{
   if(args.Length==2&&(args[0]=="count"||args[0]=="force")){Need(ValidName(args[1]));return Existing(args[0],args[1]);}
   Need(args.Length>=6&&args[0]=="run"&&ValidName(args[2]));foreach(int n in new[]{1,3,5})Need(Path.GetFullPath(args[n])==args[n]);Need(Directory.Exists(args[5])&&!File.Exists(args[1]));
   // 해시를 확인한 파일을 실행이 끝날 때까지 바꾸지 못하게 잡아 둔다.
   using(var exe=new FileStream(args[3],FileMode.Open,FileAccess.Read,FileShare.Read)){
    using(var sha=SHA256.Create())Need(BitConverter.ToString(sha.ComputeHash(exe)).Replace("-","").Equals(args[4],StringComparison.OrdinalIgnoreCase));
    Launch(args[2],args[3],args[5],args.Skip(6));Task.Factory.StartNew(Controls,TaskCreationOptions.LongRunning);
    // 본체가 끝나도 묶음에 남은 것이 0이 될 때까지 기다린다. 기한을 두지 않고 강제로 끝내지 않는다.
    while(WaitForSingleObject(Child.process,50)!=0||Members().Length>0)Thread.Sleep(50);
    ended=true;
   }
  }catch{Fault=true;}
  if(!ended&&Created){
   // 세는 데 실패했다. 0이라고 말하지 않고 결과 파일도 남기지 않는다. 시작 전에 실패한 정지 상태의 본체만 묶음과 함께 끝낸다.
   if(Readers.Length==0)TerminateJobObject(Job,124);
  }
  if(Created){GetExitCodeProcess(Child.process,out exit);if(ended)Task.WaitAll(Readers,5000);}
  if(ended)using(var file=new FileStream(args[1],FileMode.CreateNew,FileAccess.Write,FileShare.None)){byte[] raw=Utf8.GetBytes(new JavaScriptSerializer().Serialize(new{group=args[2],remaining=0,exitCode=(int)exit,endedAt=DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ",CultureInfo.InvariantCulture)}));file.Write(raw,0,raw.Length);file.Flush(true);}
  Control(new{kind="FINAL",ended=ended,created=Created,pid=Child.pid,exitCode=(int)exit,fault=Fault,elapsedMs=Clock.ElapsedMilliseconds});
  Environment.Exit(ended&&!Fault?0:1);return 1;
 }
 static bool ValidName(string v){Guid id;return v.StartsWith("Local\\AnvilRun-",StringComparison.Ordinal)&&Guid.TryParseExact(v.Substring(15),"D",out id);}
}
