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

// C1 실제 확인 전용. 제품의 Agent 실행기가 아니며 권한·허가를 발급하지 않는다.
// 인자: 실행파일 해시 작업폴더 상한초 [실행 인자...]. 환경변수는 받은 그대로 자식에게 넘긴다. 토큰은 인자에 두지 않는다.
// 입력 줄: "W <한 줄>" 전달, "EOF" 자식 입력 닫기, "PROBE" 묶음 조회, "STOP" 전체 종료. 입력이 끊기면 전체를 종료한다.
// 출력 줄: "O " 자식 출력, "E " 자식 오류 출력, "C " 이 프로그램의 관측.
internal static class CodexTrialHost {
 // Windows는 콘솔 도우미(conhost)를 이 개수에 넣지 않는다.
 const uint MaxProcesses=32;const int MaxSeconds=600;const long MaxOutput=64L*1024*1024;
 static readonly Encoding Utf8=new UTF8Encoding(false,true);
 static readonly object OutputLock=new object(),InputLock=new object();
 static readonly Stopwatch Clock=new Stopwatch();
 static StreamWriter Out;static FileStream ChildInput;static IntPtr Job;static PROCESS_INFORMATION Child;
 static bool Created;static volatile bool Stop,Fault;static long OutputBytes;
 [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES{public int length;public IntPtr descriptor;[MarshalAs(UnmanagedType.Bool)]public bool inherit;}
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct STARTUPINFO{public int cb;public string reserved,desktop,title;public uint x,y,xs,ys,xc,yc,fill,flags;public ushort show,reserved2;public IntPtr reservedPtr,input,output,error;}
 [StructLayout(LayoutKind.Sequential)] struct STARTUPINFOEX{public STARTUPINFO startup;public IntPtr attributes;}
 [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION{public IntPtr process,thread;public uint pid,tid;}
 [StructLayout(LayoutKind.Sequential)] struct BASIC_LIMIT{public long processTime,jobTime;public uint flags;public UIntPtr minWorking,maxWorking;public uint active;public UIntPtr affinity;public uint priority,scheduling;}
 [StructLayout(LayoutKind.Sequential)] struct IO_COUNTERS{public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes;}
 [StructLayout(LayoutKind.Sequential)] struct EXTENDED_LIMIT{public BASIC_LIMIT basic;public IO_COUNTERS io;public UIntPtr processMemory,jobMemory,peakProcessMemory,peakJobMemory;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern IntPtr CreateJobObjectW(IntPtr attributes,string name);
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
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool TerminateProcess(IntPtr process,uint code);
 [DllImport("kernel32.dll")]static extern uint WaitForSingleObject(IntPtr handle,uint ms);
 [DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr handle);
 static void Need(bool value){if(!value)throw new InvalidOperationException("TRIAL_HOST_UNKNOWN");}
 static void Line(string prefix,string text){lock(OutputLock){Out.Write(prefix+" "+text+"\n");Out.Flush();}}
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
 static void Launch(string exe,string cwd,IEnumerable<string> args){
  Job=CreateJobObjectW(IntPtr.Zero,null);Need(Job!=IntPtr.Zero&&SetHandleInformation(Job,1,0));
  var limits=new EXTENDED_LIMIT{basic=new BASIC_LIMIT{flags=0x2000|0x8,active=MaxProcesses}};Need(SetInformationJobObject(Job,9,ref limits,(uint)Marshal.SizeOf(typeof(EXTENDED_LIMIT))));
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
  try{using(var reader=new StreamReader(stream,Utf8,false,65536)){string line;while((line=reader.ReadLine())!=null){if(Interlocked.Add(ref OutputBytes,line.Length)>MaxOutput){Fault=true;Stop=true;return;}Line(prefix,line);}}}catch{Fault=true;Stop=true;}
 }
 static void Controls(){
  try{using(var input=new StreamReader(Console.OpenStandardInput(),Utf8,false,65536)){string line;while((line=input.ReadLine())!=null){
   if(line.StartsWith("W ",StringComparison.Ordinal)){byte[] raw=Utf8.GetBytes(line.Substring(2)+"\n");lock(InputLock){Need(ChildInput!=null);ChildInput.Write(raw,0,raw.Length);ChildInput.Flush();}}
   else if(line=="EOF")CloseInput();
   else if(line=="PROBE")Control(new{kind="PROBE",processes=Members().Select(Describe).ToArray()});
   else if(line=="STOP")Stop=true;
   else throw new InvalidOperationException();
  }}}catch{Fault=true;}
  Stop=true;
 }
 static int Main(string[] args){
  Out=new StreamWriter(Console.OpenStandardOutput(),Utf8,65536);bool ok=false,forced=false,timedOut=false,exited=false;int active=-1;object[] remaining=new object[0];uint exit=259;int seconds=0;
  try{
   Need(args.Length>=4&&int.TryParse(args[3],NumberStyles.None,CultureInfo.InvariantCulture,out seconds)&&seconds>=1&&seconds<=MaxSeconds);
   Need(Path.GetFullPath(args[0])==args[0]&&Path.GetFullPath(args[2])==args[2]&&Directory.Exists(args[2]));
   // 해시를 확인한 파일을 실행이 끝날 때까지 바꾸지 못하게 잡아 둔다.
   using(var exe=new FileStream(args[0],FileMode.Open,FileAccess.Read,FileShare.Read)){
    using(var sha=SHA256.Create())Need(BitConverter.ToString(sha.ComputeHash(exe)).Replace("-","").Equals(args[1],StringComparison.OrdinalIgnoreCase));
    Launch(args[0],args[2],args.Skip(4));Task.Factory.StartNew(Controls,TaskCreationOptions.LongRunning);
    while(!(exited=WaitForSingleObject(Child.process,20)==0)){if(Clock.Elapsed.TotalSeconds>=seconds){timedOut=true;break;}if(Stop)break;}
    // 스스로 끝났으면 콘솔 도우미(conhost) 등이 정리될 시간을 2초 준다.
    for(int n=0;exited&&n<100&&Members().Length>0;n++)Thread.Sleep(20);
    remaining=Members().Select(Describe).ToArray();forced=remaining.Length>0;
   }
   ok=!Fault&&!forced;
  }catch{Fault=true;}
  finally{
   CloseInput();
   if(Created){
    // 이 프로그램이 만든 묶음만 종료한다.
    TerminateJobObject(Job,124);if(WaitForSingleObject(Child.process,10000)!=0)TerminateProcess(Child.process,124);
    for(int n=0;n<500;n++){try{active=Members().Length;}catch{active=-1;break;}if(active==0)break;Thread.Sleep(20);}
    GetExitCodeProcess(Child.process,out exit);Task.WaitAll(Readers,5000);CloseHandle(Child.thread);CloseHandle(Child.process);
   }
   if(Job!=IntPtr.Zero)CloseHandle(Job);
  }
  Control(new{kind="FINAL",ok=ok&&active==0&&!Fault,created=Created,pid=Child.pid,exitCode=(int)exit,forced=forced,timedOut=timedOut,remaining=remaining,active=Created?active:0,elapsedMs=Clock.ElapsedMilliseconds});
  Environment.Exit(ok?0:1);return 1;
 }
}
