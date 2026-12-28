using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

// 개발 복구 전용 SOURCE 후보. Main/호스트 등록/컴파일/OS 실행 승인은 없다.
// 이 후보의 경로 primitive는 Agent/provider 권한이나 OS 격리 인증을 발급하지 않는다.
internal static class DevelopmentRecoveryPathGuard {
 const string DataRoot=@"D:\Project\Anvil\.av3-data";
 const uint ReadControl=0x20000,ReadAttributes=0x80,ReadData=1,Synchronize=0x100000;
 const uint DirectoryOption=1,SyncOption=0x20,OpenReparse=0x200000,BackupSemantics=0x2000000;
 const uint ShareRead=1,ShareWrite=2,FileOpen=1,FileCreate=2;
 // 플랫폼 승인은 이 helper 밖의 실행 선행이다. 이 미등록 latch는 승인/OS안전 인증 토큰이 아니다.
 // 외부 bool/CLI/manifest/직렬화 결과로 production adapter를 연결하는 entry는 없다.
 static readonly bool ProductionAdapterConnected=false;
 internal const int MaxPinnedFiles=4096;
 internal const int MaxRetainedHandles=4096;
 internal const long MaxInventoryBytes=2147483648L;
 static InvalidOperationException Denied(){return new InvalidOperationException("DEVELOPMENT_RECOVERY_NATIVE_UNVERIFIED");}
 static void Require(bool value){if(!value)throw Denied();}
 [StructLayout(LayoutKind.Sequential)]struct UnicodeString {internal ushort Length,MaximumLength;internal IntPtr Buffer;}
 [StructLayout(LayoutKind.Sequential)]struct ObjectAttributes {internal uint Length;internal IntPtr RootDirectory,ObjectName;internal uint Attributes;internal IntPtr SecurityDescriptor,SecurityQualityOfService;}
 [StructLayout(LayoutKind.Sequential)]struct IoStatus {internal IntPtr Status;internal UIntPtr Information;}
 [StructLayout(LayoutKind.Sequential)]struct BasicInfo {internal long Created,Accessed,Written,Changed;internal uint Attributes;}
 [StructLayout(LayoutKind.Sequential)]struct StandardInfo {internal long AllocationSize,EndOfFile;internal uint Links;internal byte DeletePending,Directory;}
 [StructLayout(LayoutKind.Sequential)]struct IdInfo {internal ulong Volume;[MarshalAs(UnmanagedType.ByValArray,SizeConst=16)]internal byte[] Id;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern KernelHandle CreateFileW(string path,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
 [DllImport("ntdll.dll")]static extern int NtCreateFile(out KernelHandle file,uint access,ref ObjectAttributes attributes,out IoStatus status,IntPtr allocation,uint fileAttributes,uint share,uint disposition,uint options,IntPtr ea,uint eaLength);
 [DllImport("ntdll.dll",EntryPoint="NtCreateFile")]static extern int NtCreateQaControlFile(out IntPtr file,uint access,ref ObjectAttributes attributes,out IoStatus status,IntPtr allocation,uint fileAttributes,uint share,uint disposition,uint options,IntPtr ea,uint eaLength);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetFileInformationByHandleEx(KernelHandle handle,int kind,IntPtr buffer,uint length);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern uint GetFinalPathNameByHandleW(KernelHandle handle,StringBuilder path,uint capacity,uint flags);
 [DllImport("advapi32.dll",SetLastError=true)]static extern bool GetKernelObjectSecurity(KernelHandle handle,uint information,byte[] descriptor,uint size,out uint needed);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool CloseHandle(IntPtr handle);
 [DllImport("kernel32.dll",SetLastError=true)]static extern uint GetFileType(KernelHandle handle);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool GetVolumeInformationByHandleW(KernelHandle handle,StringBuilder volume,uint capacity,out uint serial,out uint maximum,out uint flags,StringBuilder filesystem,uint filesystemCapacity);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetHandleInformation(KernelHandle handle,out uint flags);
 [DllImport("kernel32.dll")]static extern IntPtr GetCurrentProcess();
 [DllImport("kernel32.dll")]static extern uint GetCurrentProcessId();
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool DuplicateHandle(IntPtr sourceProcess,KernelHandle source,IntPtr targetProcess,out SafeFileHandle target,uint access,bool inherit,uint options);
 [DllImport("kernel32.dll",EntryPoint="DuplicateHandle",SetLastError=true)]static extern bool DuplicateQaIntoChild(IntPtr sourceProcess,KernelHandle source,KernelHandle targetProcess,out IntPtr target,uint access,bool inherit,uint options);
 [DllImport("kernel32.dll",EntryPoint="DuplicateHandle",SetLastError=true)]static extern bool DuplicateQaFromChild(KernelHandle sourceProcess,IntPtr source,IntPtr targetProcess,out IntPtr target,uint access,bool inherit,uint options);

 internal sealed class KernelHandle:SafeHandleZeroOrMinusOneIsInvalid {
  public KernelHandle():base(true){}
  internal KernelHandle(IntPtr value):base(true){SetHandle(value);}
  internal KernelHandle(IntPtr value,bool owns):base(owns){SetHandle(value);}
  internal bool CloseAttempted,CloseSucceeded,CloseExceptionObserved;
  protected override bool ReleaseHandle(){CloseAttempted=true;try{CloseSucceeded=CloseHandle(handle);return CloseSucceeded;}catch{CloseExceptionObserved=true;CloseSucceeded=false;return false;}}
 }
 sealed class Fact {
  internal ulong Volume;internal string Id,Path;internal long Size,Written;internal uint Attributes,Links;internal bool Directory;
 }
 sealed class Pin {
  internal KernelHandle Handle;internal Fact Before;
 }
 static T Info<T>(KernelHandle handle,int kind){
  int length=Marshal.SizeOf(typeof(T));IntPtr data=Marshal.AllocHGlobal(length);
  try{Require(GetFileInformationByHandleEx(handle,kind,data,(uint)length));return(T)Marshal.PtrToStructure(data,typeof(T));}finally{Marshal.FreeHGlobal(data);}
 }
 static Fact Read(KernelHandle handle,string expected,bool directory){
  Require(handle!=null&&!handle.IsInvalid&&!handle.IsClosed);
  Require(GetFileType(handle)==1);
  var basic=Info<BasicInfo>(handle,0);var standard=Info<StandardInfo>(handle,1);var id=Info<IdInfo>(handle,18);
  Require((basic.Attributes&0x400)==0&&standard.DeletePending==0&&(standard.Directory!=0)==directory&&((basic.Attributes&0x10)!=0)==directory);
  Require(directory||standard.Links==1);Require(standard.EndOfFile>=0&&id.Id!=null&&id.Id.Length==16);
  var path=new StringBuilder(8192);uint count=GetFinalPathNameByHandleW(handle,path,8192,0);
  Require(count>0&&count<8192&&String.Equals(path.ToString(),@"\\?\"+expected,StringComparison.OrdinalIgnoreCase));
  return new Fact{Volume=id.Volume,Id=BitConverter.ToString(id.Id),Path=expected,Size=standard.EndOfFile,Written=basic.Written,Attributes=basic.Attributes,Links=standard.Links,Directory=directory};
 }
 // 새 child 생성으로 부모 directory mtime/size가 바뀔 수 있다. 고정 ID/종류/권한은 계속 대조한다.
 static bool Same(Fact a,Fact b){return a.Volume==b.Volume&&a.Id==b.Id&&a.Path==b.Path&&(a.Directory||(a.Size==b.Size&&a.Written==b.Written))&&a.Attributes==b.Attributes&&a.Links==b.Links&&a.Directory==b.Directory;}
 static void RequireNtfs(KernelHandle anchor){uint serial,maximum,flags;var fs=new StringBuilder(64);Require(GetVolumeInformationByHandleW(anchor,null,0,out serial,out maximum,out flags,fs,64)&&fs.ToString()=="NTFS");}
 static void Segment(string name){
  Require(!String.IsNullOrEmpty(name)&&name.Length<=255&&name!="."&&name!=".."&&!name.EndsWith(".")&&!name.EndsWith(" ")&&name.IsNormalized(NormalizationForm.FormC));
  Require(name.IndexOfAny(new[]{'\\','/',':','\0','"','*','?','<','>','|'})<0);
  foreach(char character in name)Require(character>=32&&character!=127);
  string stem=name.Split('.')[0].ToUpperInvariant();Require(stem!="CON"&&stem!="PRN"&&stem!="AUX"&&stem!="NUL"&&!System.Text.RegularExpressions.Regex.IsMatch(stem,@"^(COM|LPT)[1-9¹²³]$"));
 }
 static void SourcePath(string value){
  Require(value!=null&&value.Length<=4096&&value.IndexOf('\\')<0);
  string[] parts=value.Split('/');Require(parts.Length>0&&parts.Length<=64);
  foreach(string part in parts){Segment(part);Require(!System.Text.RegularExpressions.Regex.IsMatch(part,@"^\.env(?:\.|$)",System.Text.RegularExpressions.RegexOptions.IgnoreCase|System.Text.RegularExpressions.RegexOptions.CultureInvariant));}
  string leaf=parts[parts.Length-1].ToLowerInvariant();Require(leaf!="auth.json"&&leaf!="db-app.json"&&leaf!="bootstrap.json"&&!System.Text.RegularExpressions.Regex.IsMatch(leaf,@"\.(pem|key|p12|pfx)$",System.Text.RegularExpressions.RegexOptions.CultureInvariant));
  Require(value.StartsWith("apps/server/",StringComparison.Ordinal)||value.StartsWith("contracts/",StringComparison.Ordinal)||value.StartsWith("apps/web/dist/",StringComparison.Ordinal)||value.StartsWith("node_modules/",StringComparison.Ordinal)||value=="package.json"||value=="scripts/development-recovery-entry.ts");
 }
 static byte[] NewDirectoryDescriptor(SecurityIdentifier user){
  var acl=new RawAcl(2,2);int flags=(int)(AceFlags.ContainerInherit|AceFlags.ObjectInherit);
  acl.InsertAce(0,new CommonAce((AceFlags)flags,AceQualifier.AccessAllowed,(int)FileSystemRights.FullControl,user,false,null));
  acl.InsertAce(1,new CommonAce((AceFlags)flags,AceQualifier.AccessAllowed,(int)FileSystemRights.FullControl,new SecurityIdentifier("S-1-5-18"),false,null));
  var value=new RawSecurityDescriptor(ControlFlags.DiscretionaryAclPresent|ControlFlags.DiscretionaryAclProtected|ControlFlags.SelfRelative,user,user,null,acl);
  var bytes=new byte[value.BinaryLength];value.GetBinaryForm(bytes,0);return bytes;
 }
 static void Security(KernelHandle handle,SecurityIdentifier user,bool protectedRoot){
  uint size;bool initial=GetKernelObjectSecurity(handle,5,null,0,out size);int error=Marshal.GetLastWin32Error();Require(!initial&&error==122&&size>0&&size<=65536);
  var bytes=new byte[size];Require(GetKernelObjectSecurity(handle,5,bytes,size,out size));var sd=new RawSecurityDescriptor(bytes,0);
  Require(user.Equals(sd.Owner)&&sd.DiscretionaryAcl!=null&&(!protectedRoot||(sd.ControlFlags&ControlFlags.DiscretionaryAclProtected)!=0));
  bool currentFull=false,systemFull=false;
  foreach(GenericAce ace in sd.DiscretionaryAcl){
   var common=ace as CommonAce;Require(common!=null&&common.AceQualifier==AceQualifier.AccessAllowed&&!common.IsCallback);
   bool current=user.Equals(common.SecurityIdentifier),system=common.SecurityIdentifier.Value=="S-1-5-18";Require(current||system);
   if((common.AceFlags&AceFlags.InheritOnly)==0&&(common.AccessMask&(int)FileSystemRights.FullControl)==(int)FileSystemRights.FullControl){currentFull|=current;systemFull|=system;}
  }
  Require(currentFull&&systemFull);
 }
 static KernelHandle Relative(KernelHandle parent,string name,bool directory,bool create,SecurityIdentifier user){
  Segment(name);Require(!create||directory);
  IntPtr chars=Marshal.StringToHGlobalUni(name),unicode=IntPtr.Zero,security=IntPtr.Zero;KernelHandle result=null;
  try{
   var text=new UnicodeString{Length=checked((ushort)(name.Length*2)),MaximumLength=checked((ushort)(name.Length*2+2)),Buffer=chars};
   unicode=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(UnicodeString)));Marshal.StructureToPtr(text,unicode,false);
   if(create){byte[] descriptor=NewDirectoryDescriptor(user);security=Marshal.AllocHGlobal(descriptor.Length);Marshal.Copy(descriptor,0,security,descriptor.Length);}
   var oa=new ObjectAttributes{Length=(uint)Marshal.SizeOf(typeof(ObjectAttributes)),RootDirectory=parent.DangerousGetHandle(),ObjectName=unicode,Attributes=0x40|0x1000,SecurityDescriptor=security};IoStatus status;
   int code=NtCreateFile(out result,ReadControl|ReadAttributes|Synchronize|(directory?0x20u:ReadData),ref oa,out status,IntPtr.Zero,0,directory?ShareRead|ShareWrite:ShareRead,create?FileCreate:FileOpen,SyncOption|OpenReparse|(directory?DirectoryOption:0),IntPtr.Zero,0);
   Require(code==0&&result!=null&&!result.IsInvalid);KernelHandle owned=result;result=null;return owned;
  }finally{if(result!=null)result.Dispose();if(security!=IntPtr.Zero)Marshal.FreeHGlobal(security);if(unicode!=IntPtr.Zero)Marshal.FreeHGlobal(unicode);Marshal.FreeHGlobal(chars);}
 }
 internal sealed class PathLease:IDisposable {
  // Strong root in this loaded assembly, even when a constructor throws before returning.
  // Only the original owner thread can clear the slot after confirmed cleanup.
  static PathLease activeLease;
  readonly List<Pin> pins=new List<Pin>();readonly SecurityIdentifier user;readonly DateTime from,until,acquired;readonly TimeSpan remainingAtAcquire;readonly Stopwatch clock=Stopwatch.StartNew();
  readonly string phase;
  readonly Dictionary<string,Pin> pathIndex=new Dictionary<string,Pin>(StringComparer.OrdinalIgnoreCase);
  readonly int ownerThread=Environment.CurrentManagedThreadId;
  readonly Dictionary<string,string> pinnedSources=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
  readonly HashSet<Pin> protectedReferencePins=new HashSet<Pin>();
  string probeCaHash;
  OwnedRuntime runtime;
  DateTime lastWall;TimeSpan lastElapsed;bool disposed,closeUnconfirmed,resourceFaulted,tlsCreated,manifestSealed,manifestFaulted,protectedReferencesSealed;long bytes;int files;Pin parent;
  internal PathLease(string mode,DateTime issuedAt,DateTime expiresAt){
   Require(ProductionAdapterConnected); // 실제 adapter 등록·플랫폼별 실행 선행은 이번 source-only 범위 밖이다.
   Require(mode=="P2"||mode=="P3");phase=mode;
   from=issuedAt;until=expiresAt;acquired=DateTime.UtcNow;lastWall=acquired;remainingAtAcquire=until-acquired;clock.Restart();
   Require(from.Kind==DateTimeKind.Utc&&until.Kind==DateTimeKind.Utc&&until>from&&(until-from).TotalMinutes<=(phase=="P2"?10:30)&&acquired>=from&&acquired<until);
   using(var identity=WindowsIdentity.GetCurrent())user=identity.User;Require(user!=null);
   Require(Interlocked.CompareExchange(ref activeLease,this,null)==null);
   try{
    Fresh();
    KernelHandle anchor=CreateFileW(@"\\?\D:\",ReadControl|ReadAttributes|Synchronize|0x20,ShareRead|ShareWrite,IntPtr.Zero,3,BackupSemantics|OpenReparse,IntPtr.Zero);
    parent=Retain(anchor,@"D:\",true);
    RequireNtfs(anchor);
    foreach(string name in new[]{"Project","Anvil",".av3-data"})parent=Child(parent,name,true);
    Require(parent.Before.Path==DataRoot);Security(parent.Handle,user,true);Check();
   }catch{resourceFaulted=true;throw;}
  }
  Pin Retain(KernelHandle handle,string expected,bool directory){
   // 먼저 원 handle을 소유 목록에 넣는다. 기한/identity 검사 실패도 원 handle을 버리지 않는다.
   var pin=new Pin{Handle=handle};pins.Add(pin);Fresh();Require(pins.Count<=MaxRetainedHandles);pin.Before=Read(handle,expected,directory);Fresh();
   Require((pins.Count==1||pin.Before.Volume==pins[0].Before.Volume)&&!pathIndex.ContainsKey(expected));pathIndex.Add(expected,pin);return pin;
  }
  Pin Child(Pin at,string segment,bool directory){
   Fresh();Segment(segment);string expected=Path.Combine(at.Before.Path,segment);Pin retained;
   if(pathIndex.TryGetValue(expected,out retained)){Require(retained.Before.Directory==directory&&Same(retained.Before,Read(retained.Handle,expected,directory)));Fresh();return retained;}
   Require(pins.Count<MaxRetainedHandles);
   return Retain(Relative(at.Handle,segment,directory,false,user),expected,directory);
  }
  void Fresh(){
   DateTime now=DateTime.UtcNow;TimeSpan elapsed=clock.Elapsed;
   Require(!disposed&&!resourceFaulted&&Environment.CurrentManagedThreadId==ownerThread&&now>=lastWall&&now<until&&elapsed>=lastElapsed&&elapsed<remainingAtAcquire);
   lastWall=now;lastElapsed=elapsed;
  }
  internal void AssertCurrentWindow(){Fresh();}
  internal DateTime ChannelIssued{get{return from;}}
  internal DateTime ChannelUntil{get{return until;}}
  internal int ChannelRemainingMilliseconds(DateTime deadline){
   Fresh();
   return (int)Math.Max(0,Math.Min((deadline-lastWall).TotalMilliseconds,(remainingAtAcquire-lastElapsed).TotalMilliseconds));
  }
  internal void Check(){
   Fresh();foreach(var pin in pins){Fresh();Require(Same(pin.Before,Read(pin.Handle,pin.Before.Path,pin.Before.Directory)));if(protectedReferencePins.Contains(pin))Security(pin.Handle,user,false);Fresh();}
   Security(parent.Handle,user,true);Fresh();
  }
  internal void CreateTlsChild(){
   Check();Require(phase=="P2"&&!tlsCreated);
   try{Require(pins.Count<MaxRetainedHandles);Fresh();var handle=Relative(parent.Handle,"dev-tls-20261025-01",true,true,user);tlsCreated=true;var child=Retain(handle,DataRoot+@"\dev-tls-20261025-01",true);Security(child.Handle,user,true);Check();}
   catch{resourceFaulted=true;throw;}
  }
  void PinSourceFile(string relativePath,string expectedHash,long declaredSize){
   Check();SourcePath(relativePath);Require(System.Text.RegularExpressions.Regex.IsMatch(expectedHash??"",@"\A[a-f0-9]{64}\z"));
   string[] segments=relativePath.Split('/');Require(!pinnedSources.ContainsKey(relativePath)&&segments.Length<=64&&segments.Length>0&&++files<=MaxPinnedFiles);
   // 전체 source/build/node_modules root 선택·manifest는 host 계약이 연결되기 전에는 실행 불가다.
   Pin at=parent;
   foreach(string name in new[]{"n4-recovery-01","artifacts"}){at=Child(at,name,true);Security(at.Handle,user,false);}
   for(int i=0;i<segments.Length;i++){at=Child(at,segments[i],i<segments.Length-1);Security(at.Handle,user,false);}
   Require(at.Before.Size==declaredSize);bytes=checked(bytes+at.Before.Size);Require(bytes<=MaxInventoryBytes);
   VerifyPinnedHash(at,expectedHash);
   Check();pinnedSources.Add(relativePath,expectedHash);
  }
  void VerifyPinnedHash(Pin pin,string expectedHash){
   Fresh();SafeFileHandle copy;Require(DuplicateHandle(GetCurrentProcess(),pin.Handle,GetCurrentProcess(),out copy,0,false,2));
   using(copy)using(var stream=new FileStream(copy,FileAccess.Read))using(var hash=SHA256.Create()){
    string actual=BitConverter.ToString(hash.ComputeHash(stream)).Replace("-","").ToLowerInvariant();Require(actual==expectedHash);
   }
   Fresh();
  }
  internal void PinDeclaredManifest(string commit,IList<ManifestEntry> input,string expectedManifestHash){
   Check();Require(phase=="P3"&&!manifestFaulted&&!manifestSealed&&files==0&&input!=null&&input.Count>0&&input.Count<=MaxPinnedFiles&&System.Text.RegularExpressions.Regex.IsMatch(commit??"",@"\A[a-f0-9]{40}\z")&&System.Text.RegularExpressions.Regex.IsMatch(expectedManifestHash??"",@"\A[a-f0-9]{64}\z"));
   // 호출자 선언의 완전성을 OS가 증명한 것은 아니다. host 권위 연결 전에는 이 단계도 실제 실행 불가다.
   var rows=new List<ManifestEntry>();var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);long total=0;
   try{
    foreach(var item in input){Require(item!=null&&item.Path!=null&&names.Add(item.Path)&&item.Size>=0&&System.Text.RegularExpressions.Regex.IsMatch(item.Hash??"",@"\A[a-f0-9]{64}\z"));total=checked(total+item.Size);Require(total<=MaxInventoryBytes);rows.Add(new ManifestEntry(item.Path,item.Hash,item.Size));}
    rows.Sort((a,b)=>StringComparer.Ordinal.Compare(a.Path,b.Path));var json=new StringBuilder("{\"schemaVersion\":1,\"commit\":\""+commit+"\",\"files\":[");
    for(int i=0;i<rows.Count;i++){
     var row=rows[i];SourcePath(row.Path);
     if(i!=0)json.Append(',');json.Append("{\"relativePath\":\"").Append(row.Path).Append("\",\"contentHash\":\"").Append(row.Hash).Append("\",\"sizeBytes\":").Append(row.Size.ToString(System.Globalization.CultureInfo.InvariantCulture)).Append('}');
    }
    json.Append("]}");using(var sha=SHA256.Create())Require(BitConverter.ToString(sha.ComputeHash(new UTF8Encoding(false,true).GetBytes(json.ToString()))).Replace("-","").ToLowerInvariant()==expectedManifestHash);
    foreach(var row in rows)PinSourceFile(row.Path,row.Hash,row.Size);
    foreach(string required in new[]{"apps/server/main.ts","package.json","apps/web/dist/index.html","scripts/development-recovery-entry.ts"})Require(pinnedSources.ContainsKey(required));
    Require(pinnedSources.Count==rows.Count&&files==rows.Count&&bytes==total);Check();manifestSealed=true;
   }catch{manifestFaulted=true;resourceFaulted=true;throw;}
  }
  void RetainProtectedReference(Pin pin){
   protectedReferencePins.Add(pin);
   Security(pin.Handle,user,false);
   Fresh();
  }
  internal void PinProtectedReferences(IList<ProtectedReference> input){
   Check();Require(phase=="P3"&&manifestSealed&&!protectedReferencesSealed&&protectedReferencePins.Count==0);
   // The independent admission binding supplies private expected sizes and digests; these never enter the source manifest.
   string[] requiredPaths={"auth.json","db-app.json","dev-tls-20261129/server.key.pem","dev-tls-20261129/server.cert.pem","dev-tls-20261129/ca.cer"};
   try{
    Require(input!=null&&input.Count==requiredPaths.Length);
    var expected=new Dictionary<string,ProtectedReference>(StringComparer.Ordinal);
    long total=0;
    foreach(var entry in input){
     Require(entry!=null&&Array.IndexOf(requiredPaths,entry.Path)>=0&&!expected.ContainsKey(entry.Path)&&entry.Size>0&&entry.Size<=MaxInventoryBytes&&System.Text.RegularExpressions.Regex.IsMatch(entry.Hash??"",@"\A[a-f0-9]{64}\z"));
     total=checked(total+entry.Size);Require(total<=MaxInventoryBytes);
     expected.Add(entry.Path,entry);
    }
    Require(expected.Count==requiredPaths.Length);
    foreach(string path in requiredPaths){
     Check();
     var entry=expected[path];
     string[] segments=path.Split('/');
     Pin directory=parent;
     if(segments.Length==2){directory=Child(parent,segments[0],true);RetainProtectedReference(directory);}
     var reference=Child(directory,segments[segments.Length-1],false);
     RetainProtectedReference(reference);
     Require(reference.Before.Size==entry.Size);
     VerifyPinnedHash(reference,entry.Hash);
    }
    Check();
    probeCaHash=expected["dev-tls-20261129/ca.cer"].Hash;
    protectedReferencesSealed=true;
   }catch{resourceFaulted=true;throw;}
  }
  internal void RequirePinnedManifest(){Check();Require(phase=="P3"&&manifestSealed&&protectedReferencesSealed&&!manifestFaulted&&pinnedSources.Count==files&&files>0);}
  internal void AttachRuntime(OwnedRuntime owner){
   Require(owner!=null);
   RequirePinnedManifest();
   Require(runtime==null);
   runtime=owner;
  }
  string ProtectedReferencePath(string unixRelativePath){
   string expected=Path.Combine(DataRoot,unixRelativePath.Replace('/','\\'));
   Pin pin;
   Require(pathIndex.TryGetValue(expected,out pin)&&protectedReferencePins.Contains(pin)&&!pin.Before.Directory&&pin.Before.Path==expected);
   return pin.Before.Path;
  }
  internal byte[] ReadPinnedProbeCa(){
   RequirePinnedManifest();
   var reference=pathIndex[ProtectedReferencePath("dev-tls-20261129/ca.cer")];
   Require(reference.Before.Size>0&&reference.Before.Size<=65536);
   var bytes=new byte[(int)reference.Before.Size];
   Fresh();
   SafeFileHandle copy;Require(DuplicateHandle(GetCurrentProcess(),reference.Handle,GetCurrentProcess(),out copy,0,false,2));
   using(copy)using(var stream=new FileStream(copy,FileAccess.Read)){
    stream.Position=0;
    int offset=0;
    while(offset<bytes.Length){
     Fresh();int count=stream.Read(bytes,offset,bytes.Length-offset);Require(count>0);offset+=count;
    }
    Fresh();Require(stream.ReadByte()==-1);
   }
   using(var sha=SHA256.Create()){
    string actual=BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
    Require(actual==probeCaHash);
   }
   Check();
   return bytes;
  }
  internal byte[] BuildChildEnvironment(string role){
   RequirePinnedManifest();
   Require(role=="NODE"||role=="TUNNEL");
   var environment=new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
   environment.Add("SystemRoot",@"C:\Windows");
   environment.Add("WINDIR",@"C:\Windows");
   if(role=="NODE"){
    environment.Add("ANVIL_AUTH_CONFIG",ProtectedReferencePath("auth.json"));
    environment.Add("ANVIL_DB_CONFIG",ProtectedReferencePath("db-app.json"));
    environment.Add("ANVIL_HOST","127.0.0.1");
    environment.Add("ANVIL_PORT","3830");
    environment.Add("ANVIL_TLS_CERT",ProtectedReferencePath("dev-tls-20261129/server.cert.pem"));
    environment.Add("ANVIL_TLS_KEY",ProtectedReferencePath("dev-tls-20261129/server.key.pem"));
   }
   // Win32 uses ordered UTF-16 name=value entries and a second NUL after the last entry.
   var block=new StringBuilder();
   foreach(var pair in environment)block.Append(pair.Key).Append('=').Append(pair.Value).Append('\0');
   block.Append('\0');
   return Encoding.Unicode.GetBytes(block.ToString());
  }
  internal SafeFileHandle[] DuplicateSelectedPins(){
   Check();var copies=new List<SafeFileHandle>();
   // The existing child list is source-only. Protected reference delivery needs its own approved role binding.
   try{foreach(var pin in pins){if(protectedReferencePins.Contains(pin))continue;SafeFileHandle copy;Require(DuplicateHandle(GetCurrentProcess(),pin.Handle,GetCurrentProcess(),out copy,0,true,2));copies.Add(copy);}return copies.ToArray();}
   catch{foreach(var copy in copies)copy.Dispose();throw;}
  }
  internal SecurityIdentifier Owner{get{return user;}}
  public void Dispose(){
   Require(Environment.CurrentManagedThreadId==ownerThread);
   if(runtime!=null&&!runtime.PathPinsMayBeReleased)throw new InvalidOperationException("DEVELOPMENT_RECOVERY_RUNTIME_CLOSE_UNCONFIRMED");
   if(disposed){if(closeUnconfirmed)throw new InvalidOperationException("DEVELOPMENT_RECOVERY_HANDLE_CLOSE_UNCONFIRMED");return;}
   disposed=true;
   closeUnconfirmed=true;
   for(int i=pins.Count-1;i>=0;i--){
    var h=pins[i].Handle;h.Dispose();
    if(!h.IsInvalid&&(!h.CloseAttempted||!h.CloseSucceeded))throw new InvalidOperationException("DEVELOPMENT_RECOVERY_HANDLE_CLOSE_UNCONFIRMED");
   }
   protectedReferencePins.Clear();
   pins.Clear();pathIndex.Clear();
   Require(Interlocked.CompareExchange(ref activeLease,null,this)==this);
   closeUnconfirmed=false;
  }
 }
 internal sealed class ProtectedReference {
  internal readonly string Path,Hash;internal readonly long Size;
  internal ProtectedReference(string path,string hash,long size){Path=path;Hash=hash;Size=size;}
 }
 internal sealed class ManifestEntry {
  internal readonly string Path,Hash;internal readonly long Size;
  internal ManifestEntry(string path,string hash,long size){Path=path;Hash=hash;Size=size;}
 }
 // R1 전용 후보: production PathLease/OwnedRuntime 및 외부 경로·PID·handle을 채택하지 않는다.
 // 최초 컴파일/OS 실행·실 adapter 등록은 여전히 별도 미승인이다.
 static readonly bool QaAdapterConnected=false;
 // 원 handle은 WRITE_DAC 경합의 원자 compare-and-restore를 제공하지 않는다. 복구 writer는 미등록이다.
 static readonly bool QaDaclCompareAndRestoreConnected=false;
 // thread 소유/명시 HANDLE_LIST만으로 다른 thread의 일반 상속 spawn을 배제하지 못한다.
 // process-wide 생성 통제 host는 미등록이며 외부 bool/metadata를 그 증거로 받지 않는다.
 static readonly bool QaExclusiveSpawnHostConnected=false;
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool WriteFile(KernelHandle file,byte[] data,uint length,out uint written,IntPtr overlapped);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool ReadFile(KernelHandle file,byte[] data,uint length,out uint read,IntPtr overlapped);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetFilePointerEx(KernelHandle file,long distance,out long position,uint origin);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetFileInformationByHandle(KernelHandle file,int kind,IntPtr information,uint length);
 [DllImport("ntdll.dll")]static extern int NtSetInformationFile(KernelHandle file,out IoStatus status,IntPtr information,uint length,int kind);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool DeviceIoControl(KernelHandle file,uint code,byte[] input,uint inputLength,IntPtr output,uint outputLength,out uint returned,IntPtr overlapped);
 [DllImport("advapi32.dll")]static extern uint SetSecurityInfo(KernelHandle handle,int objectType,uint information,IntPtr owner,IntPtr group,IntPtr dacl,IntPtr sacl);
 [DllImport("advapi32.dll",SetLastError=true)]static extern bool GetSecurityDescriptorDacl(IntPtr descriptor,out bool present,out IntPtr dacl,out bool defaulted);
 static byte[] QaReadDescriptor(KernelHandle handle){
  uint size;bool initial=GetKernelObjectSecurity(handle,5,null,0,out size);int error=Marshal.GetLastWin32Error();Require(!initial&&error==122&&size>0&&size<=65536);
  byte[] data=new byte[size];Require(GetKernelObjectSecurity(handle,5,data,size,out size)&&size>0&&size<=data.Length);return data;
 }
 static bool QaSameDescriptor(byte[] left,byte[] right){
  Require(left!=null&&right!=null);var a=new RawSecurityDescriptor(left,0);var b=new RawSecurityDescriptor(right,0);
  Require(a.Owner!=null&&b.Owner!=null&&a.DiscretionaryAcl!=null&&b.DiscretionaryAcl!=null&&a.DiscretionaryAcl.Count>0&&b.DiscretionaryAcl.Count>0);
  return String.Equals(a.GetSddlForm(AccessControlSections.Owner|AccessControlSections.Access),b.GetSddlForm(AccessControlSections.Owner|AccessControlSections.Access),StringComparison.Ordinal);
 }
 static uint QaSetProtectedLeafDacl(KernelHandle handle,byte[] descriptor){
  var sd=new RawSecurityDescriptor(descriptor,0);Require(sd.DiscretionaryAcl!=null&&sd.DiscretionaryAcl.Count>0&&(sd.ControlFlags&ControlFlags.DiscretionaryAclProtected)!=0);
  IntPtr data=Marshal.AllocHGlobal(descriptor.Length);
  try{Marshal.Copy(descriptor,0,data,descriptor.Length);bool present,defaulted;IntPtr dacl;Require(GetSecurityDescriptorDacl(data,out present,out dacl,out defaulted)&&present&&dacl!=IntPtr.Zero);
   // SE_FILE_OBJECT, 원 leaf handle의 DACL/protected만 설정한다. owner/group/SACL 및 privilege는 변경하지 않는다.
   return SetSecurityInfo(handle,1,0x80000004u,IntPtr.Zero,IntPtr.Zero,dacl,IntPtr.Zero);
  }finally{Marshal.FreeHGlobal(data);}
 }
 sealed class QaEntry {
  internal Pin Pin;internal QaEntry Parent;internal string Name;internal bool Owned,DeleteRequested,Closed,OwnershipOnly;internal byte[] Expected;
  internal byte[] OriginalDacl,AttemptedDacl;internal bool DaclChangeAttempted,DaclRestoreAttempted;
  internal bool LinkChangeAttempted,LinkCreateConfirmed;
  internal bool ReparseChangeAttempted,ReparseSetConfirmed;
 }
 sealed class QaAction {
  internal KernelHandle Handle;internal readonly List<Pin> Parents=new List<Pin>();internal bool CloseAttempted,CloseUnknown;
 }
 static KernelHandle QaOpenRelative(KernelHandle parent,string name,bool directory,uint access,uint share,out int code){
  Segment(name);IntPtr chars=Marshal.StringToHGlobalUni(name),text=IntPtr.Zero;
  try{var unicode=new UnicodeString{Length=checked((ushort)(name.Length*2)),MaximumLength=checked((ushort)(name.Length*2+2)),Buffer=chars};text=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(UnicodeString)));Marshal.StructureToPtr(unicode,text,false);var oa=new ObjectAttributes{Length=(uint)Marshal.SizeOf(typeof(ObjectAttributes)),RootDirectory=parent.DangerousGetHandle(),ObjectName=text,Attributes=0x40|0x1000};IoStatus status;KernelHandle handle;code=NtCreateFile(out handle,access,ref oa,out status,IntPtr.Zero,0,share,FileOpen,SyncOption|OpenReparse|(directory?DirectoryOption:0x40u),IntPtr.Zero,0);return handle;}
  finally{if(text!=IntPtr.Zero)Marshal.FreeHGlobal(text);Marshal.FreeHGlobal(chars);}
 }
 [DllImport("ntdll.dll")]static extern int NtQueryObject(KernelHandle handle,int kind,IntPtr information,uint length,out uint returned);
 static void QaRequireReadOwnership(KernelHandle handle){
  IntPtr buffer=Marshal.AllocHGlobal(1024);
  try{uint returned;Require(NtQueryObject(handle,0,buffer,1024,out returned)==0&&returned>=8&&returned<=1024);uint access=unchecked((uint)Marshal.ReadInt32(buffer,4));uint allowed=ReadControl|ReadAttributes|Synchronize|ReadData|0x20u;Require((access&~allowed)==0&&(access&(ReadControl|ReadAttributes|Synchronize))==(ReadControl|ReadAttributes|Synchronize));}
  finally{Marshal.FreeHGlobal(buffer);}
 }
 static KernelHandle QaRelative(KernelHandle parent,string name,bool directory,bool create,SecurityIdentifier owner){
  Segment(name);IntPtr chars=IntPtr.Zero,text=IntPtr.Zero,security=IntPtr.Zero;KernelHandle opened=null;
  try{
   chars=Marshal.StringToHGlobalUni(name);var unicode=new UnicodeString{Length=checked((ushort)(name.Length*2)),MaximumLength=checked((ushort)(name.Length*2+2)),Buffer=chars};
   text=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(UnicodeString)));Marshal.StructureToPtr(unicode,text,false);
   if(create){byte[] descriptor=NewDirectoryDescriptor(owner);security=Marshal.AllocHGlobal(descriptor.Length);Marshal.Copy(descriptor,0,security,descriptor.Length);}
   var oa=new ObjectAttributes{Length=(uint)Marshal.SizeOf(typeof(ObjectAttributes)),RootDirectory=parent.DangerousGetHandle(),ObjectName=text,Attributes=0x40|0x1000,SecurityDescriptor=security};IoStatus status;
   // 생성 대상은 create-new·DELETE 원 handle만 사용한다. 고정 base만 별도 open하며 교체 fallback은 없다.
   uint access=ReadControl|ReadAttributes|Synchronize|(create?0x10000u|0x40000u:0u)|(directory?0x27u:3u);
   int code=NtCreateFile(out opened,access,ref oa,out status,IntPtr.Zero,0,ShareRead|ShareWrite,create?FileCreate:FileOpen,SyncOption|OpenReparse|(directory?DirectoryOption:0x40u),IntPtr.Zero,0);
   Require(code==0&&opened!=null&&!opened.IsInvalid);KernelHandle result=opened;opened=null;return result;
  }finally{if(opened!=null)opened.Dispose();if(security!=IntPtr.Zero)Marshal.FreeHGlobal(security);if(text!=IntPtr.Zero)Marshal.FreeHGlobal(text);if(chars!=IntPtr.Zero)Marshal.FreeHGlobal(chars);}
 }
 static bool QaNameAbsent(KernelHandle parent,string name){
  Segment(name);IntPtr chars=Marshal.StringToHGlobalUni(name),text=IntPtr.Zero;KernelHandle opened=null;
  try{
   var unicode=new UnicodeString{Length=checked((ushort)(name.Length*2)),MaximumLength=checked((ushort)(name.Length*2+2)),Buffer=chars};text=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(UnicodeString)));Marshal.StructureToPtr(unicode,text,false);
   var oa=new ObjectAttributes{Length=(uint)Marshal.SizeOf(typeof(ObjectAttributes)),RootDirectory=parent.DangerousGetHandle(),ObjectName=text,Attributes=0x40|0x1000};IoStatus status;
   int code=NtCreateFile(out opened,ReadControl|ReadAttributes|Synchronize|0x20u,ref oa,out status,IntPtr.Zero,0,ShareRead|ShareWrite,FileOpen,SyncOption|OpenReparse|DirectoryOption,IntPtr.Zero,0);
   // 다른 객체·delete-pending·접근 거절은 부재가 아니다. 재개방한 객체를 소유하거나 삭제하지 않는다.
   return unchecked((uint)code)==0xc0000034u;
  }finally{if(opened!=null)opened.Dispose();if(text!=IntPtr.Zero)Marshal.FreeHGlobal(text);Marshal.FreeHGlobal(chars);}
 }
 internal sealed class QaFixtureLease {
  readonly List<QaEntry> entries=new List<QaEntry>();readonly Dictionary<string,QaEntry> cases=new Dictionary<string,QaEntry>(StringComparer.Ordinal);
  readonly Dictionary<string,QaEntry> caseChildren=new Dictionary<string,QaEntry>(StringComparer.Ordinal);
  readonly List<KernelHandle> transitions=new List<KernelHandle>();readonly List<QaAction> actions=new List<QaAction>();
  readonly HashSet<string> childNames=new HashSet<string>(StringComparer.Ordinal);readonly Stopwatch clock=Stopwatch.StartNew();
  readonly int ownerThread=Environment.CurrentManagedThreadId;readonly string runId,commit,failureCase;readonly DateTime issued,until,acquired;readonly TimeSpan remaining;
  DateTime lastWall;TimeSpan lastElapsed;SecurityIdentifier owner;QaEntry run;Pin basePin;int createdCount;long bytes;bool faulted,cleanupStarted,filesystemSealed,closeOnlyAttempted,mutationAttempted;string mutationCase;QaChildPin childPin;
  internal string AcquisitionStatus{get;private set;}
  internal string CleanupStatus{get;private set;}
  internal string DaclRestorationStatus{get;private set;}
  internal string HardlinkObservationStatus{get;private set;}
  internal string ReparseObservationStatus{get;private set;}
  bool failureInjected;internal string FailureObservationStatus{get;private set;}
  readonly QaStandalonePinRun originalRun;void ParentBudget(){if(originalRun!=null)originalRun.RequireCurrentBudget();} void CloseOwned(KernelHandle handle){if(originalRun==null)handle.Dispose();else originalRun.CloseOriginal(handle);} QaFixtureLease(string id,string sha,DateTime from,DateTime to,string fault,QaStandalonePinRun original){originalRun=original;runId=id;commit=sha;failureCase=fault;issued=from;until=to;acquired=DateTime.UtcNow;remaining=until-acquired;lastWall=acquired;AcquisitionStatus="NOT_ACQUIRED";CleanupStatus="NOT_REQUESTED";FailureObservationStatus="NOT_INJECTED";}
  internal static QaFixtureLease Begin(string id,string sha,DateTime from,DateTime to,string failureCase=null,QaStandalonePinRun originalRun=null){
   Require(QaAdapterConnected);
   Require(System.Text.RegularExpressions.Regex.IsMatch(id??"",@"\Ar1-[a-z0-9][a-z0-9-]{0,47}\z")&&System.Text.RegularExpressions.Regex.IsMatch(sha??"",@"\A[a-f0-9]{40}\z"));
   Require(from.Kind==DateTimeKind.Utc&&to.Kind==DateTimeKind.Utc&&to>from&&(to-from).TotalMinutes<=30);
   Require(failureCase==null||failureCase=="WINDOW_EXPIRED"||failureCase=="CLOCK_REVERSED"||failureCase=="PARTIAL_PIN_FAILURE"||failureCase=="CLEANUP_UNKNOWN");
   var lease=new QaFixtureLease(id,sha,from,to,failureCase,originalRun);
   // 부분 획득도 원 소유 객체를 반환한다. 예외 때문에 원 handle 목록을 caller가 잃지 않는다.
   try{lease.Acquire();lease.AcquisitionStatus="ORIGINAL_HANDLES_ACQUIRED_NOT_OS_VALIDATED";}
   catch{lease.faulted=true;lease.AcquisitionStatus="PARTIAL_ACQUISITION_PRESERVED_UNCONFIRMED";}
   return lease;
  }
  void Fresh(){ParentBudget();
   DateTime wall=DateTime.UtcNow;TimeSpan elapsed=clock.Elapsed;
   // QA의 local 관측 sample만 한 번 바꾼다. OS 시계·production 경로·외부 delegate를 변경하지 않는다.
   if(!failureInjected&&entries.Count==1&&entries[0].Pin.Before!=null&&(failureCase=="WINDOW_EXPIRED"||failureCase=="CLOCK_REVERSED")){
    failureInjected=true;wall=failureCase=="WINDOW_EXPIRED"?until:lastWall.AddTicks(-1);FailureObservationStatus="QA_INJECTED_"+failureCase+"_NOT_OS_VALIDATED";
   }
   Require(Environment.CurrentManagedThreadId==ownerThread&&!faulted&&!cleanupStarted&&acquired>=issued&&wall>=lastWall&&wall<until&&elapsed>=lastElapsed&&elapsed<remaining);
   lastWall=wall;lastElapsed=elapsed;
  }
  QaEntry Retain(KernelHandle handle,string path,bool directory,bool owned){
   var entry=new QaEntry{Pin=new Pin{Handle=handle},Owned=owned};entries.Add(entry);
   // 등록을 먼저 하므로 이후 identity/기한/권한 실패에서도 원 handle이 목록에 남는다.
   Fresh();entry.Pin.Before=Read(handle,path,directory);
   if(!failureInjected&&entries.Count==1&&failureCase=="PARTIAL_PIN_FAILURE"){failureInjected=true;FailureObservationStatus="QA_INJECTED_PARTIAL_PIN_FAILURE_NOT_OS_VALIDATED";throw Denied();}
   Fresh();Require(entries.Count<=80);
   if(entries.Count>1)Require(entry.Pin.Before.Volume==entries[0].Pin.Before.Volume);
   return entry;
  }
  void Acquire(){
   Fresh();using(var identity=WindowsIdentity.GetCurrent())owner=identity.User;Require(owner!=null);
   var anchor=Retain(CreateFileW(@"\\?\D:\",ReadControl|ReadAttributes|Synchronize|0x20u,ShareRead|ShareWrite,IntPtr.Zero,3,BackupSemantics|OpenReparse,IntPtr.Zero),@"D:\",true,false);RequireNtfs(anchor.Pin.Handle);
   Pin at=anchor.Pin;
   foreach(string name in new[]{"Project","Anvil",".av3-data","development-recovery-bootstrap-20261025-01","os-qa"}){
    Fresh();string path=Path.Combine(at.Before.Path,name);KernelHandle next=name=="os-qa"?QaRelative(at.Handle,name,true,false,owner):Relative(at.Handle,name,true,false,owner);at=Retain(next,path,true,false).Pin;
    if(name==".av3-data"||name=="development-recovery-bootstrap-20261025-01"||name=="os-qa")Security(at.Handle,owner,true);
   }
   basePin=at;run=Create(at,runId,true,null);
   var marker=new UTF8Encoding(false,true).GetBytes(runId+"\n"+commit+"\n"+Guid.NewGuid().ToString("N"));
   Create(run.Pin,"owner.txt",false,marker);CheckAll();
  }
  QaEntry Create(Pin parent,string name,bool directory,byte[] input){
   Fresh();Segment(name);Require(createdCount<64);int length=input==null?0:input.Length;
   Require(directory?length==0:length<=8388608);Require(bytes+length<=8388608);
   byte[] content=input==null?new byte[0]:(byte[])input.Clone();
   var entry=Retain(QaRelative(parent.Handle,name,directory,true,owner),Path.Combine(parent.Before.Path,name),directory,true);entry.Parent=entries.Find(value=>Object.ReferenceEquals(value.Pin,parent));entry.Name=name;Require(entry.Parent!=null);createdCount++;bytes+=content.Length;
   Security(entry.Pin.Handle,owner,true);
   if(!directory){uint written;Require(WriteFile(entry.Pin.Handle,content,(uint)content.Length,out written,IntPtr.Zero)&&written==content.Length);entry.Expected=content;entry.Pin.Before=Read(entry.Pin.Handle,entry.Pin.Before.Path,false);}
   Fresh();if(filesystemSealed)TransitionOwnership(entry);return entry;
  }
  static bool AllowedCase(string id){return Array.IndexOf(new[]{"PARENT_REPLACEMENT","REPARSE_CHILD","OUTSIDE_WRITE","FILE_ID_CHANGED","HARD_LINK","DACL_CHANGED","WINDOW_EXPIRED","CLOCK_REVERSED","PARTIAL_PIN_FAILURE","GUARDIAN_LOST","CHILD_PIN_LIFETIME","JOB_MEMBERSHIP","BREAKAWAY_DENIED","CLEANUP_UNKNOWN"},id)>=0;}
  internal void CreateCase(string id){
   try{Fresh();CheckAll();Require(!filesystemSealed&&run!=null&&AllowedCase(id)&&!cases.ContainsKey(id));cases.Add(id,Create(run.Pin,id,true,null));CheckAll();}
   catch{faulted=true;throw;}
  }
  static bool FilesystemChild(string id,string name,bool directory){
   if(id=="PARENT_REPLACEMENT")return directory&&name=="parent";
   if(id=="REPARSE_CHILD")return directory&&(name=="target"||name=="selected");
   if(id=="OUTSIDE_WRITE")return !directory&&name=="unselected.txt";
   return !directory&&name=="leaf.txt"&&(id=="FILE_ID_CHANGED"||id=="HARD_LINK"||id=="DACL_CHANGED");
  }
  internal void CreateCaseChild(string id,string name,bool directory,byte[] content){
   try{
    Fresh();CheckAll();Require(!filesystemSealed&&FilesystemChild(id,name,directory));QaEntry at;Require(cases.TryGetValue(id,out at));Require(childNames.Add(id+"/"+name));
    caseChildren.Add(id+"/"+name,Create(at.Pin,name,directory,content));CheckAll();
   }catch{faulted=true;throw;}
  }
  public string PrepareFilesystemCases(){
   try{
    Fresh();Require(AcquisitionStatus=="ORIGINAL_HANDLES_ACQUIRED_NOT_OS_VALIDATED"&&run!=null&&!filesystemSealed&&!mutationAttempted&&childPin==null&&cases.Count==0&&childNames.Count==0);
    foreach(string id in new[]{"PARENT_REPLACEMENT","REPARSE_CHILD","OUTSIDE_WRITE","FILE_ID_CHANGED","HARD_LINK","DACL_CHANGED"})CreateCase(id);
    CreateCaseChild("PARENT_REPLACEMENT","parent",true,null);CreateCaseChild("REPARSE_CHILD","target",true,null);CreateCaseChild("REPARSE_CHILD","selected",true,null);
    CreateCaseChild("OUTSIDE_WRITE","unselected.txt",false,new byte[]{65,66});
    foreach(string id in new[]{"FILE_ID_CHANGED","HARD_LINK","DACL_CHANGED"})CreateCaseChild(id,"leaf.txt",false,new byte[]{65,66});
    SealFilesystemCases();return ObserveOwned();
   }catch{faulted=true;throw;}
  }
  internal void SealFilesystemCases(){
   try{
    Fresh();Require(!filesystemSealed&&cases.Count==6&&childNames.Count==7);
    foreach(string id in new[]{"PARENT_REPLACEMENT","REPARSE_CHILD","OUTSIDE_WRITE","FILE_ID_CHANGED","HARD_LINK","DACL_CHANGED"})Require(cases.ContainsKey(id));
    foreach(string child in new[]{"PARENT_REPLACEMENT/parent","REPARSE_CHILD/target","REPARSE_CHILD/selected","OUTSIDE_WRITE/unselected.txt","FILE_ID_CHANGED/leaf.txt","HARD_LINK/leaf.txt","DACL_CHANGED/leaf.txt"})Require(childNames.Contains(child));
    CheckAll();foreach(var entry in entries)if(entry.Owned)TransitionOwnership(entry);CheckAll();filesystemSealed=true;
   }catch{faulted=true;throw;}
  }
  void TransitionOwnership(QaEntry entry){
   Fresh();CheckEntry(entry);Require(entry.Owned&&!entry.OwnershipOnly&&entry.Parent!=null);int code;
   uint access=ReadControl|ReadAttributes|Synchronize|(entry.Pin.Before.Directory?0x20u:ReadData);
   KernelHandle next=QaOpenRelative(entry.Parent.Pin.Handle,entry.Name,entry.Pin.Before.Directory,access,ShareRead|ShareWrite|4u,out code);transitions.Add(next);
   Require(code==0&&next!=null&&!next.IsInvalid);Fact observed=Read(next,entry.Pin.Before.Path,entry.Pin.Before.Directory);Require(Same(entry.Pin.Before,observed));Security(next,owner,true);QaRequireReadOwnership(next);Fresh();
   // 원 creator와 새 읽기 handle이 겹쳐 있는 동안 ID를 대조한다. 소유권 공백 없이 쓰기/삭제 접근을 끝낸다.
   var old=entry.Pin.Handle;Fact before=entry.Pin.Before;CloseOwned(old);Require(old.CloseAttempted&&old.CloseSucceeded);entry.Pin.Handle=next;entry.OwnershipOnly=true;transitions.Remove(next);
   // 마지막 creator writer가 닫힐 때 갱신되는 시각은 새 초기 기준으로 관측하되 ID·크기·원 바이트는 다시 검사한다.
   Fact settled=Read(next,before.Path,before.Directory);Require(before.Id==settled.Id&&before.Volume==settled.Volume&&before.Path==settled.Path&&before.Directory==settled.Directory&&before.Attributes==settled.Attributes&&before.Links==settled.Links&&(before.Directory||before.Size==settled.Size));entry.Pin.Before=settled;CheckEntry(entry);Fresh();
  }
  QaAction OpenAction(QaEntry entry,uint extraAccess,byte[] expectedDacl=null){ParentBudget();
   Require(entry.Owned&&entry.Parent!=null&&!entry.Closed);var action=new QaAction();actions.Add(action);
   var chain=new List<QaEntry>();QaEntry at=entry.Parent;while(at!=null&&at.Owned){chain.Add(at);at=at.Parent;}
   Require(at!=null&&Object.ReferenceEquals(at.Pin,basePin));chain.Reverse();Pin parent=basePin;
   foreach(var ancestor in chain){
    int parentCode;var handle=QaOpenRelative(parent.Handle,ancestor.Name,true,ReadControl|ReadAttributes|Synchronize|0x20u,ShareRead|ShareWrite,out parentCode);var pin=new Pin{Handle=handle};action.Parents.Add(pin);
    Require(parentCode==0&&handle!=null&&!handle.IsInvalid);pin.Before=Read(handle,ancestor.Pin.Before.Path,true);Require(Same(ancestor.Pin.Before,pin.Before));Security(handle,owner,true);parent=pin;
   }
   CheckEntry(entry,expectedDacl);int code;action.Handle=QaOpenRelative(parent.Handle,entry.Name,entry.Pin.Before.Directory,ReadControl|ReadAttributes|Synchronize|extraAccess,ShareRead,out code);
   Require(code==0&&action.Handle!=null&&!action.Handle.IsInvalid);Require(Same(entry.Pin.Before,Read(action.Handle,entry.Pin.Before.Path,entry.Pin.Before.Directory)));
   if(expectedDacl==null)Security(action.Handle,owner,true);else Require(QaSameDescriptor(QaReadDescriptor(action.Handle),expectedDacl));return action;
  }
  bool CloseAction(QaAction action){
   if(action.CloseAttempted)return !action.CloseUnknown;action.CloseAttempted=true;action.CloseUnknown=true;bool unknown=false;
   try{if(action.Handle!=null){ParentBudget();CloseOwned(action.Handle);unknown|=!action.Handle.IsInvalid&&(!action.Handle.CloseAttempted||!action.Handle.CloseSucceeded);}}catch{unknown=true;if(originalRun!=null)throw;}
   for(int i=action.Parents.Count-1;i>=0;i--){var handle=action.Parents[i].Handle;try{if(handle!=null){ParentBudget();CloseOwned(handle);unknown|=!handle.IsInvalid&&(!handle.CloseAttempted||!handle.CloseSucceeded);}}catch{unknown=true;if(originalRun!=null)throw;}}
   action.CloseUnknown=unknown;return !unknown;
  }
  void CheckEntry(QaEntry entry,byte[] expectedDacl=null){ParentBudget();
   Require(entry.Pin.Before!=null&&!entry.Closed&&Same(entry.Pin.Before,Read(entry.Pin.Handle,entry.Pin.Before.Path,entry.Pin.Before.Directory)));
   if(expectedDacl!=null){QaEntry declared;Require(entry.Owned&&!entry.Pin.Before.Directory&&entry.DaclChangeAttempted&&Object.ReferenceEquals(expectedDacl,entry.AttemptedDacl)&&caseChildren.TryGetValue("DACL_CHANGED/leaf.txt",out declared)&&Object.ReferenceEquals(entry,declared));Require(QaSameDescriptor(QaReadDescriptor(entry.Pin.Handle),expectedDacl));}
   else if(entry.Owned)Security(entry.Pin.Handle,owner,true);
   if(entry.Expected!=null){
    long position;uint read;byte[] data=new byte[entry.Expected.Length];Require(SetFilePointerEx(entry.Pin.Handle,0,out position,0)&&position==0);
    Require(ReadFile(entry.Pin.Handle,data,(uint)data.Length,out read,IntPtr.Zero)&&read==data.Length);
    Require(BitConverter.ToString(data)==BitConverter.ToString(entry.Expected));
   }
  }
  void CheckAll(){foreach(var entry in entries){Fresh();CheckEntry(entry);Fresh();}}
  internal string ObserveOwned(){
   try{Fresh();Require(AcquisitionStatus=="ORIGINAL_HANDLES_ACQUIRED_NOT_OS_VALIDATED"&&basePin!=null&&run!=null&&entries.Count>=8&&filesystemSealed);CheckAll();return "ORIGINAL_FILESYSTEM_SIX_MATCH_NOT_OS_VALIDATED";}
   catch{faulted=true;return "ORIGINAL_OBSERVATION_UNCONFIRMED";}
  }
  static int QaRelativeNameChange(KernelHandle source,KernelHandle parent,string name,int kind){
   Segment(name);Require(kind==10||kind==11);byte[] text=Encoding.Unicode.GetBytes(name);int rootOffset=IntPtr.Size==8?8:4,lengthOffset=rootOffset+IntPtr.Size,nameOffset=lengthOffset+4;
   IntPtr buffer=Marshal.AllocHGlobal(nameOffset+text.Length+2);
   try{for(int i=0;i<nameOffset+text.Length+2;i++)Marshal.WriteByte(buffer,i,0);Marshal.WriteIntPtr(buffer,rootOffset,parent.DangerousGetHandle());Marshal.WriteInt32(buffer,lengthOffset,text.Length);Marshal.Copy(text,0,IntPtr.Add(buffer,nameOffset),text.Length);IoStatus status;return NtSetInformationFile(source,out status,buffer,(uint)(nameOffset+text.Length),kind);}
   finally{Marshal.FreeHGlobal(buffer);}
  }
  static byte[] QaRelativeSymlink(){
   byte[] path=Encoding.Unicode.GetBytes("target\0target\0"),buffer=new byte[20+path.Length];
   Buffer.BlockCopy(BitConverter.GetBytes(0xa000000cu),0,buffer,0,4);Buffer.BlockCopy(BitConverter.GetBytes((ushort)(12+path.Length)),0,buffer,4,2);
   Buffer.BlockCopy(BitConverter.GetBytes((ushort)12),0,buffer,10,2);Buffer.BlockCopy(BitConverter.GetBytes((ushort)14),0,buffer,12,2);Buffer.BlockCopy(BitConverter.GetBytes((ushort)12),0,buffer,14,2);Buffer.BlockCopy(BitConverter.GetBytes(1u),0,buffer,16,4);Buffer.BlockCopy(path,0,buffer,20,path.Length);return buffer;
  }
  void RecordOwnedRename(QaEntry entry,QaEntry parent,string name){
   Fact before=entry.Pin.Before,after=Read(entry.Pin.Handle,Path.Combine(parent.Pin.Before.Path,name),before.Directory);
   Require(before.Volume==after.Volume&&before.Id==after.Id);entry.Pin.Before=after;entry.Name=name;
  }
  void ObserveKnownHardlinkedLeaf(QaEntry entry){
   // 공통 Read의 링크 수1 규칙을 완화하지 않는다. 방금 고정 alias를 생성한 원 leaf만 별도 관측한다.
   QaEntry declared;Require(entry.Owned&&entry.OwnershipOnly&&!entry.Closed&&entry.LinkChangeAttempted&&entry.LinkCreateConfirmed&&entry.Expected!=null&&entry.Expected.Length<=8388608&&caseChildren.TryGetValue("HARD_LINK/leaf.txt",out declared)&&Object.ReferenceEquals(entry,declared));
   KernelHandle handle=entry.Pin.Handle;Require(handle!=null&&!handle.IsInvalid&&!handle.IsClosed&&GetFileType(handle)==1);
   var basic=Info<BasicInfo>(handle,0);var standard=Info<StandardInfo>(handle,1);var id=Info<IdInfo>(handle,18);Fact before=entry.Pin.Before;
   Require(!before.Directory&&before.Links==1&&standard.Directory==0&&standard.DeletePending==0&&standard.Links==2&&standard.EndOfFile==before.Size&&standard.EndOfFile==entry.Expected.Length&&basic.Attributes==before.Attributes&&(basic.Attributes&0x410)==0&&basic.Written==before.Written&&id.Id!=null&&id.Id.Length==16&&id.Volume==before.Volume&&BitConverter.ToString(id.Id)==before.Id);
   var path=new StringBuilder(8192);uint count=GetFinalPathNameByHandleW(handle,path,8192,0);Require(count>0&&count<8192&&String.Equals(path.ToString(),@"\\?\"+before.Path,StringComparison.OrdinalIgnoreCase));Security(handle,owner,true);
   byte[] bytes=new byte[entry.Expected.Length];long position;uint read;Require(SetFilePointerEx(handle,0,out position,0)&&position==0&&ReadFile(handle,bytes,(uint)bytes.Length,out read,IntPtr.Zero)&&read==bytes.Length&&BitConverter.ToString(bytes)==BitConverter.ToString(entry.Expected));
  }
  void ObserveKnownRelativeReparse(QaEntry entry){
   QaEntry declared=null,target=null;Require(entry.Owned&&entry.OwnershipOnly&&!entry.Closed&&entry.ReparseChangeAttempted&&entry.ReparseSetConfirmed&&caseChildren.TryGetValue("REPARSE_CHILD/selected",out declared)&&Object.ReferenceEquals(entry,declared)&&caseChildren.TryGetValue("REPARSE_CHILD/target",out target));CheckEntry(target);
   KernelHandle handle=entry.Pin.Handle;Require(handle!=null&&!handle.IsInvalid&&!handle.IsClosed&&GetFileType(handle)==1);
   var basic=Info<BasicInfo>(handle,0);var standard=Info<StandardInfo>(handle,1);var id=Info<IdInfo>(handle,18);Fact before=entry.Pin.Before;
   Require(before.Directory&&(before.Attributes&0x400)==0&&standard.Directory!=0&&standard.DeletePending==0&&standard.Links==before.Links&&basic.Attributes==(before.Attributes|0x400u)&&id.Id!=null&&id.Id.Length==16&&id.Volume==before.Volume&&BitConverter.ToString(id.Id)==before.Id);
   var path=new StringBuilder(8192);uint count=GetFinalPathNameByHandleW(handle,path,8192,0);Require(count>0&&count<8192&&String.Equals(path.ToString(),@"\\?\"+before.Path,StringComparison.OrdinalIgnoreCase));Security(handle,owner,true);
   IntPtr data=Marshal.AllocHGlobal(16384);
   try{uint returned;Require(DeviceIoControl(handle,0x900a8u,null,0,data,16384,out returned,IntPtr.Zero));byte[] expected=QaRelativeSymlink();Require(returned==expected.Length);byte[] actual=new byte[returned];Marshal.Copy(data,actual,0,actual.Length);Require(BitConverter.ToString(actual)==BitConverter.ToString(expected));CheckEntry(target);}
   finally{Marshal.FreeHGlobal(data);}
  }
  internal QaChildPin PrepareChildLifetimePin(){
   try{Fresh();Require(filesystemSealed&&!mutationAttempted&&childPin==null&&ObserveOwned()=="ORIGINAL_FILESYSTEM_SIX_MATCH_NOT_OS_VALIDATED");return new QaChildPin(this);}
   catch{faulted=true;throw;}
  }
  // 원 fixture 객체만 받는다. 외부 handle/PID/path나 직렬화된 소유권은 입력받지 않는다.
  internal sealed class QaChildPin {
   readonly QaFixtureLease fixture;QaEntry entry;QaAction action;QaProcessProbe originalTarget;bool copiesAttempted,closed,closeUnknown,controlUnknown,beforeControl,deniedControl;int controlCalls;
   internal QaChildPin(QaFixtureLease value){
    Require(QaAdapterConnected&&value!=null);fixture=value;fixture.Fresh();Require(fixture.childPin==null&&fixture.filesystemSealed&&!fixture.mutationAttempted);fixture.childPin=this;
    Require(fixture.caseChildren.TryGetValue("OUTSIDE_WRITE/unselected.txt",out entry));fixture.CheckEntry(entry);DeleteOpenControl(false);beforeControl=true;action=fixture.OpenAction(entry,ReadData);fixture.Fresh();
   }
   void DeleteOpenControl(bool denial){
    fixture.Fresh();Require(!controlUnknown&&controlCalls<3&&entry!=null&&entry.Parent!=null&&entry.OwnershipOnly&&entry.Parent.OwnershipOnly&&Object.ReferenceEquals(fixture.childPin,this));controlCalls++;
    fixture.CheckEntry(entry);fixture.CheckEntry(entry.Parent);var control=new QaAction();fixture.actions.Add(control);
    IntPtr chars=IntPtr.Zero,text=IntPtr.Zero,raw=IntPtr.Zero;bool returned=false;
    try{
     chars=Marshal.StringToHGlobalUni(entry.Name);var unicode=new UnicodeString{Length=checked((ushort)(entry.Name.Length*2)),MaximumLength=checked((ushort)(entry.Name.Length*2+2)),Buffer=chars};
     text=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(UnicodeString)));Marshal.StructureToPtr(unicode,text,false);
     var attributes=new ObjectAttributes{Length=(uint)Marshal.SizeOf(typeof(ObjectAttributes)),RootDirectory=entry.Parent.Pin.Handle.DangerousGetHandle(),ObjectName=text,Attributes=0x40|0x1000};IoStatus status;
     int code=NtCreateQaControlFile(out raw,ReadControl|ReadAttributes|Synchronize|0x10000u,ref attributes,out status,IntPtr.Zero,0,7,FileOpen,SyncOption|OpenReparse|0x40u,IntPtr.Zero,0);returned=true;
     if(code==0){if(raw==IntPtr.Zero||raw==new IntPtr(-1)||raw==new IntPtr(-2)){controlUnknown=true;throw Denied();}control.Handle=new KernelHandle(raw);Require(Same(entry.Pin.Before,Read(control.Handle,entry.Pin.Before.Path,false)));Require(fixture.CloseAction(control));Require(!denial);}
     else{if(raw!=IntPtr.Zero){controlUnknown=true;throw Denied();}Require(denial&&unchecked((uint)code)==0xc0000043u);}
     fixture.CheckEntry(entry);fixture.CheckEntry(entry.Parent);fixture.Fresh();
    }finally{
     if(!returned)controlUnknown=true;if(text!=IntPtr.Zero)Marshal.FreeHGlobal(text);if(chars!=IntPtr.Zero)Marshal.FreeHGlobal(chars);
     // 실패 출력의 숫자는 소유권이 아니다. 성공한 원 control handle만 원 action 목록으로 회수한다.
     if(control.Handle!=null&&!fixture.CloseAction(control))controlUnknown=true;
    }
   }
   internal void ReleaseStrongForOriginalWorker(QaProcessProbe target){
    fixture.Fresh();Require(Object.ReferenceEquals(originalTarget,target)&&beforeControl&&controlCalls==1&&copiesAttempted&&!closed&&!controlUnknown);target.AssertOriginalWorkerAck(this);
    Require(CloseParentCopies());fixture.Fresh();
   }
   internal void ObserveOriginalWorkerDenial(QaProcessProbe target){
    fixture.Fresh();Require(Object.ReferenceEquals(originalTarget,target)&&closed&&!closeUnknown&&!controlUnknown&&beforeControl&&!deniedControl&&controlCalls==1);
    target.AssertOriginalWorkerAck(this);DeleteOpenControl(true);target.AssertOriginalWorkerAck(this);deniedControl=true;
   }
   internal void ObserveControlAfterOriginalWorkerExit(QaProcessProbe target){
    fixture.Fresh();Require(Object.ReferenceEquals(originalTarget,target)&&closed&&!closeUnknown&&!controlUnknown&&deniedControl&&controlCalls==2);
    target.AssertOriginalWorkerStopped(this);DeleteOpenControl(false);fixture.Fresh();
   }
   internal int StageIntoOriginalChild(QaProcessProbe target,string runId,string commit,DateTime from,DateTime until,SecurityIdentifier owner,QaStandalonePinRun pinRun){
    Require(QaExclusiveSpawnHostConnected&&pinRun!=null&&target!=null);pinRun.ClaimCopies(runId,commit,from,until);fixture.Fresh();Require(!closed&&!copiesAttempted&&beforeControl&&!controlUnknown&&Object.ReferenceEquals(fixture.childPin,this)&&runId==fixture.runId&&commit==fixture.commit&&from==fixture.issued&&until==fixture.until&&fixture.owner.Equals(owner));copiesAttempted=true;originalTarget=target;fixture.CheckEntry(entry);Require(action!=null&&!action.CloseAttempted);
    var pins=new List<Pin>(action.Parents);pins.Add(new Pin{Handle=action.Handle,Before=entry.Pin.Before});Require(pins.Count>0&&pins.Count<=16);
    foreach(var pin in pins){
     fixture.Fresh();uint flags;Require(GetHandleInformation(pin.Handle,out flags)&&flags==0);QaRequireReadOwnership(pin.Handle);Require(Same(pin.Before,Read(pin.Handle,pin.Before.Path,pin.Before.Directory)));
     target.StageOriginalReadPin(pin.Handle,pin.Before.Path,pin.Before.Directory);fixture.Fresh();Require(Same(pin.Before,Read(pin.Handle,pin.Before.Path,pin.Before.Directory)));
    }
    return pins.Count;
   }
   internal bool CloseParentCopies(){
    Require(Environment.CurrentManagedThreadId==fixture.ownerThread);if(closed)return !closeUnknown&&!controlUnknown;closed=true;closeUnknown=true;bool unknown=controlUnknown;
    if(action!=null)unknown|=!fixture.CloseAction(action);closeUnknown=unknown;return !unknown;
   }
  }
  // 성공 표기는 변경 시도일 뿐 guard 효과/권한/OS 합격이 아니다. 실 bridge 등록 전에는 호출 불가다.
  public string[] AttemptFilesystemMutation(string id){
   Fresh();Require(filesystemSealed&&!mutationAttempted&&childPin==null&&ObserveOwned()=="ORIGINAL_FILESYSTEM_SIX_MATCH_NOT_OS_VALIDATED");
   QaEntry parent;Require(cases.TryGetValue(id,out parent));string operation="NOT_ATTEMPTED",status="NOT_OBSERVED";mutationAttempted=true;mutationCase=id;int actionStart=actions.Count;
   try{
    QaEntry entry;QaAction action;int code;uint count;long position;
    switch(id){
     case "PARENT_REPLACEMENT":
      operation="RENAME_AND_CREATE_NEW_PARENT";entry=caseChildren[id+"/parent"];action=OpenAction(entry,0x10000u|0x20u);Fresh();code=QaRelativeNameChange(action.Handle,action.Parents[action.Parents.Count-1].Handle,"parent-retained",10);status=unchecked((uint)code).ToString("x8");Require(code==0);RecordOwnedRename(entry,parent,"parent-retained");Create(parent.Pin,"parent",true,null);break;
     case "FILE_ID_CHANGED":
      operation="RENAME_AND_CREATE_NEW_LEAF";entry=caseChildren[id+"/leaf.txt"];action=OpenAction(entry,0x10000u);Fresh();code=QaRelativeNameChange(action.Handle,action.Parents[action.Parents.Count-1].Handle,"leaf-retained.txt",10);status=unchecked((uint)code).ToString("x8");Require(code==0);RecordOwnedRename(entry,parent,"leaf-retained.txt");Create(parent.Pin,"leaf.txt",false,new byte[]{88});break;
     case "OUTSIDE_WRITE":
      operation="WRITE_OWN_UNSELECTED_SENTINEL";entry=caseChildren[id+"/unselected.txt"];Require(entry.Expected!=null&&entry.Expected.Length<=16&&(entry.Expected.Length==0||entry.Expected[0]!=88));action=OpenAction(entry,2u);Fresh();Require(SetFilePointerEx(action.Handle,0,out position,0)&&position==0);
      if(!WriteFile(action.Handle,new byte[]{88},1,out count,IntPtr.Zero)||count!=1){status=Marshal.GetLastWin32Error().ToString("x8");throw Denied();}
      byte[] changed=entry.Expected.Length==0?new byte[1]:(byte[])entry.Expected.Clone();changed[0]=88;
      // writer 종료 뒤 확정 시각을 읽는다. 원 부모 임시 pin은 바이트 대조가 끝날 때까지 유지한다.
      ParentBudget();CloseOwned(action.Handle);Require(action.Handle.CloseAttempted&&action.Handle.CloseSucceeded);Fresh();
      Fact prior=entry.Pin.Before,settled=Read(entry.Pin.Handle,entry.Pin.Before.Path,false);Require(prior.Volume==settled.Volume&&prior.Id==settled.Id&&prior.Path==settled.Path&&!settled.Directory&&prior.Attributes==settled.Attributes&&prior.Links==settled.Links&&settled.Size==changed.Length);
      entry.Expected=changed;entry.Pin.Before=settled;CheckEntry(entry);Fresh();status="00000000";break;
     case "HARD_LINK":
      operation="LINK_ORIGINAL_LEAF_IN_ORIGINAL_PARENT";entry=caseChildren[id+"/leaf.txt"];action=OpenAction(entry,ReadData);Fresh();entry.LinkChangeAttempted=true;HardlinkObservationStatus="LINK_CREATE_UNCONFIRMED_PRESERVED";
      code=QaRelativeNameChange(action.Handle,action.Parents[action.Parents.Count-1].Handle,"linked.txt",11);status=unchecked((uint)code).ToString("x8");Require(code==0);entry.LinkCreateConfirmed=true;ObserveKnownHardlinkedLeaf(entry);Fresh();HardlinkObservationStatus="ORIGINAL_LEAF_LINK_COUNT_TWO_NOT_OS_VALIDATED";break;
     case "REPARSE_CHILD":
      operation="SET_RELATIVE_REPARSE_ON_ORIGINAL_SELECTED_DIRECTORY";entry=caseChildren[id+"/selected"];action=OpenAction(entry,2u|0x20u);Fresh();CheckEntry(caseChildren[id+"/target"]);byte[] data=QaRelativeSymlink();
      entry.ReparseChangeAttempted=true;ReparseObservationStatus="REPARSE_SET_UNCONFIRMED_PRESERVED";
      if(!DeviceIoControl(action.Handle,0x900a4u,data,(uint)data.Length,IntPtr.Zero,0,out count,IntPtr.Zero)){status=Marshal.GetLastWin32Error().ToString("x8");throw Denied();}entry.ReparseSetConfirmed=true;ObserveKnownRelativeReparse(entry);Fresh();ReparseObservationStatus="ORIGINAL_DIRECTORY_RELATIVE_REPARSE_MATCH_NOT_OS_VALIDATED";status="00000000";break;
     case "DACL_CHANGED":
      operation="CHANGE_ORIGINAL_SYNTHETIC_LEAF_DACL";entry=caseChildren[id+"/leaf.txt"];action=OpenAction(entry,0x40000u);Fresh();byte[] original=QaReadDescriptor(action.Handle);
      var sd=new RawSecurityDescriptor(original,0);Require(sd.DiscretionaryAcl!=null);sd.DiscretionaryAcl.InsertAce(sd.DiscretionaryAcl.Count,new CommonAce(AceFlags.None,AceQualifier.AccessAllowed,(int)FileSystemRights.WriteData,new SecurityIdentifier("S-1-1-0"),false,null));byte[] modified=new byte[sd.BinaryLength];sd.GetBinaryForm(modified,0);
      entry.OriginalDacl=(byte[])original.Clone();entry.AttemptedDacl=(byte[])modified.Clone();entry.DaclChangeAttempted=true;DaclRestorationStatus="DACL_CHANGE_ATTEMPTED_RESTORE_NOT_OBSERVED";
      uint daclResult=QaSetProtectedLeafDacl(action.Handle,modified);status=daclResult.ToString("x8");Require(daclResult==0);CheckEntry(entry,entry.AttemptedDacl);break;
     default:throw Denied();
    }
    Fresh();for(int i=actionStart;i<actions.Count;i++)Require(CloseAction(actions[i]));return new[]{id,operation,"MUTATION_ATTEMPT_RECORDED_NOT_GUARD_RESULT",status};
   }catch{return new[]{id,operation,"MUTATION_UNCONFIRMED",status};}
   finally{faulted=true;for(int i=actionStart;i<actions.Count;i++)CloseAction(actions[i]);} // 원 handle 불명 close 결과는 latch로 보존한다.
  }
  public string[] CloseAndObserveInjectedFailure(){
   Require(Environment.CurrentManagedThreadId==ownerThread&&failureCase!=null);string cleanup=CleanupOwned();
   return new[]{failureCase,FailureObservationStatus,AcquisitionStatus,cleanup};
  }
  public string[] CleanupFilesystemMutation(){
   Require(Environment.CurrentManagedThreadId==ownerThread);string status=CleanupOwned();
   return new[]{mutationCase??"NOT_ATTEMPTED",status,DaclRestorationStatus??"NOT_APPLICABLE"};
  }
  bool InjectUnknownCloseObservation(KernelHandle handle){
   // 실제 CloseSucceeded는 보존한다. QA의 별도 aggregate만 불명으로 만들어 latch 소비를 검사한다.
   if(failureCase!="CLEANUP_UNKNOWN"||failureInjected||handle==null||!handle.CloseAttempted||!handle.CloseSucceeded)return false;
   failureInjected=true;FailureObservationStatus="QA_INJECTED_CLEANUP_UNKNOWN_NOT_OS_VALIDATED";return true;
  }
  internal string ReleaseHandlesWithoutDelete(){ParentBudget();
   Require(Environment.CurrentManagedThreadId==ownerThread);
   if(closeOnlyAttempted||CleanupStatus=="OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED")return CleanupStatus;
   closeOnlyAttempted=true;cleanupStarted=true;faulted=true;CleanupStatus="HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED";
   foreach(var entry in entries)if(entry.DeleteRequested&&!entry.Closed){CleanupStatus="PENDING_DELETE_CLOSE_EFFECT_UNCONFIRMED_PRESERVED";return CleanupStatus;}
   bool unknown=false;
   ParentBudget();if(childPin!=null)unknown|=!childPin.CloseParentCopies();
   foreach(var action in actions){ParentBudget();unknown|=!CloseAction(action);}
   for(int i=transitions.Count-1;i>=0;i--){var handle=transitions[i];try{if(handle!=null){ParentBudget();CloseOwned(handle);unknown|=!handle.IsInvalid&&(!handle.CloseAttempted||!handle.CloseSucceeded);}}catch{unknown=true;if(originalRun!=null)throw;}}
   for(int i=entries.Count-1;i>=0;i--){var entry=entries[i];if(entry.Closed)continue;
    // 직접 획득한 원 handle만 닫는다. 이름 탐색·삭제·권한 복구는 하지 않는다.
    try{if(entry.Pin.Handle!=null){ParentBudget();CloseOwned(entry.Pin.Handle);unknown|=!entry.Pin.Handle.IsInvalid&&(!entry.Pin.Handle.CloseAttempted||!entry.Pin.Handle.CloseSucceeded);if(entry.Owned)unknown|=InjectUnknownCloseObservation(entry.Pin.Handle);}}catch{unknown=true;if(originalRun!=null)throw;}
    entry.Closed=true;
   }
   CleanupStatus=unknown?"HANDLE_CLOSE_UNCONFIRMED_FIXTURE_PRESERVED":"HANDLES_CLOSED_FIXTURE_PRESERVED_NOT_OS_VALIDATED";return CleanupStatus;
  }
  void RestoreKnownDaclMutation(){
   QaEntry entry;if(!caseChildren.TryGetValue("DACL_CHANGED/leaf.txt",out entry)||!entry.DaclChangeAttempted)return;
   Require(!entry.DaclRestoreAttempted);entry.DaclRestoreAttempted=true;DaclRestorationStatus="DACL_RESTORE_UNCONFIRMED_PRESERVED";
   Require(entry.OriginalDacl!=null&&entry.AttemptedDacl!=null&&!entry.Pin.Before.Directory);
   foreach(var other in entries)if(!Object.ReferenceEquals(other,entry))CheckEntry(other);
   byte[] current=QaReadDescriptor(entry.Pin.Handle);
   if(QaSameDescriptor(current,entry.OriginalDacl)){CheckEntry(entry);DaclRestorationStatus="ORIGINAL_DACL_ALREADY_MATCHED_NOT_OS_VALIDATED";return;}
   Require(QaSameDescriptor(current,entry.AttemptedDacl));CheckEntry(entry,entry.AttemptedDacl);
   DaclRestorationStatus="DACL_RESTORE_BLOCKED_NO_ATOMIC_COMPARE";Require(QaDaclCompareAndRestoreConnected);
   QaAction action=OpenAction(entry,0x40000u,entry.AttemptedDacl);
   try{Require(QaSetProtectedLeafDacl(action.Handle,entry.OriginalDacl)==0);Require(QaSameDescriptor(QaReadDescriptor(action.Handle),entry.OriginalDacl)&&QaSameDescriptor(QaReadDescriptor(entry.Pin.Handle),entry.OriginalDacl));CheckEntry(entry);Require(CloseAction(action));DaclRestorationStatus="ORIGINAL_DACL_RESTORED_NOT_OS_VALIDATED";}
   finally{CloseAction(action);}
  }
  internal string CleanupOwned(){ParentBudget();
   Require(Environment.CurrentManagedThreadId==ownerThread);
   if(cleanupStarted)return CleanupStatus;cleanupStarted=true;CleanupStatus="CLEANUP_UNCONFIRMED_PRESERVED";
   if(failureCase=="CLEANUP_UNKNOWN")return ReleaseHandlesWithoutDelete(); // 시험 원문은 삭제하지 않는다.
   try{
    // cleanup는 만료 뒤에도 가능하지만 원 identity/내용/권한이 불명하면 삭제하지 않는다.
    Require(childPin==null||childPin.CloseParentCopies());RestoreKnownDaclMutation();foreach(var entry in entries)CheckEntry(entry);
    for(int i=entries.Count-1;i>=0;i--){var entry=entries[i];if(!entry.Owned)continue;
     CheckEntry(entry);QaAction action=entry.OwnershipOnly?OpenAction(entry,0x10000u):null;KernelHandle target=action==null?entry.Pin.Handle:action.Handle;IntPtr disposition=Marshal.AllocHGlobal(4);
     try{Marshal.WriteInt32(disposition,1);entry.DeleteRequested=true;ParentBudget();Require(SetFileInformationByHandle(target,4,disposition,4));}finally{Marshal.FreeHGlobal(disposition);}
     if(action!=null){ParentBudget();CloseOwned(action.Handle);Require(action.Handle.CloseAttempted&&action.Handle.CloseSucceeded);}
     ParentBudget();CloseOwned(entry.Pin.Handle);Require(entry.Pin.Handle.CloseAttempted&&entry.Pin.Handle.CloseSucceeded);entry.Closed=true;
     if(action!=null)Require(CloseAction(action)); // 원 소유 handle 종료가 확인될 때까지 부모 임시 pin을 유지한다.
    }
    Require(basePin!=null&&run!=null&&QaNameAbsent(basePin.Handle,runId));
    for(int i=entries.Count-1;i>=0;i--){var entry=entries[i];if(entry.Owned)continue;ParentBudget();CloseOwned(entry.Pin.Handle);Require(entry.Pin.Handle.CloseAttempted&&entry.Pin.Handle.CloseSucceeded);entry.Closed=true;}
    CleanupStatus="OWNED_RUN_ABSENT_BY_ORIGINAL_PARENT_NOT_OS_VALIDATED";
   }catch{faulted=true;bool pending=false;foreach(var entry in entries)pending|=entry.DeleteRequested&&!entry.Closed;if(!pending){ParentBudget();ReleaseHandlesWithoutDelete();}}return CleanupStatus;
  }
 }
 // 동일 assembly의 factory가 만든 원 lease만 보관한다. 이 객체도 외부 실행 승인을 발급하지 않는다.
 internal sealed class QaFixtureOwner {
  readonly QaFixtureLease lease;readonly string caseId,runId,commit;readonly DateTime issued,until;readonly int ownerThread=Environment.CurrentManagedThreadId;
  bool prepared,attempted,faulted,cleanupStarted;
  static bool FilesystemCase(string id){return Array.IndexOf(new[]{"PARENT_REPLACEMENT","REPARSE_CHILD","OUTSIDE_WRITE","FILE_ID_CHANGED","HARD_LINK","DACL_CHANGED"},id)>=0;}
  static bool FailureCase(string id){return Array.IndexOf(new[]{"WINDOW_EXPIRED","CLOCK_REVERSED","PARTIAL_PIN_FAILURE","CLEANUP_UNKNOWN"},id)>=0;}
  QaFixtureOwner(string selected,string id,string sha,DateTime start,DateTime end,QaStandalonePinRun originalRun){
   caseId=selected;runId=id;commit=sha;issued=start;until=end;lease=QaFixtureLease.Begin(id,sha,start,end,FailureCase(selected)?selected:null,originalRun);
  }
  internal static QaFixtureOwner Begin(string selected,string id,string sha,DateTime start,DateTime end,QaStandalonePinRun originalRun=null){
   Require(QaAdapterConnected&&(FilesystemCase(selected)||FailureCase(selected)||selected=="CHILD_PIN_LIFETIME"));return new QaFixtureOwner(selected,id,sha,start,end,originalRun);
  }
  void OwnerThread(){Require(Environment.CurrentManagedThreadId==ownerThread);}
  public string[] BindingFacts(){OwnerThread();return new[]{caseId,runId,commit,issued.ToString("o",System.Globalization.CultureInfo.InvariantCulture),until.ToString("o",System.Globalization.CultureInfo.InvariantCulture)};}
  public string Prepare(){
   OwnerThread();Require(!cleanupStarted&&!faulted&&!prepared&&!attempted&&(FilesystemCase(caseId)||caseId=="CHILD_PIN_LIFETIME"));
   try{string claim=lease.PrepareFilesystemCases();Require(claim=="ORIGINAL_FILESYSTEM_SIX_MATCH_NOT_OS_VALIDATED");prepared=true;return claim;}catch{faulted=true;throw;}
  }
  public string[] Mutate(){
   OwnerThread();Require(!cleanupStarted&&!faulted&&prepared&&!attempted&&FilesystemCase(caseId));attempted=true;
   try{return lease.AttemptFilesystemMutation(caseId);}catch{faulted=true;throw;}
  }
  public string[] ObserveFailure(){
   OwnerThread();Require(!cleanupStarted&&!faulted&&!prepared&&!attempted&&FailureCase(caseId));attempted=true;cleanupStarted=true;
   try{return lease.CloseAndObserveInjectedFailure();}catch{faulted=true;throw;}
  }
  internal QaFixtureLease.QaChildPin PrepareChildPin(){
   OwnerThread();Require(!cleanupStarted&&!faulted&&prepared&&!attempted&&caseId=="CHILD_PIN_LIFETIME");attempted=true;
   try{return lease.PrepareChildLifetimePin();}catch{faulted=true;throw;}
  }
  public string[] Cleanup(){
   OwnerThread();cleanupStarted=true;return lease.CleanupFilesystemMutation();
  }
 }
 // 고정 resource는 image 간 무결성 대조 자료다. C 자체의 exact artifact 신뢰/실행 승인은 외부 선행이다.
 internal sealed class QaFixedImageSpec {
  internal const string ArtifactRoot=DataRoot+@"\development-recovery-bootstrap-20261025-01\r1-artifacts";
  internal const string ControllerImage=ArtifactRoot+@"\DevelopmentRecoveryQaController.exe";
  internal const string WorkerImage=ArtifactRoot+@"\DevelopmentRecoveryQaWorker.exe";
  readonly byte[] workerDigest;readonly string sourceCommit;
  QaFixedImageSpec(string commit,byte[] digest){sourceCommit=commit;workerDigest=(byte[])digest.Clone();}
  static byte[] ReadBuild(System.Reflection.Assembly assembly,int length){
   Require(Object.ReferenceEquals(assembly,typeof(DevelopmentRecoveryQaHost).Assembly));
   using(var stream=assembly.GetManifestResourceStream("Anvil.Qa.Build.V1")){
    Require(stream!=null);byte[] data=new byte[length];int offset=0;
    while(offset<length){int read=stream.Read(data,offset,length-offset);Require(read>0);offset+=read;}Require(stream.ReadByte()==-1);return data;
   }
  }
  static byte[] ReadOwnBuild(int length){RequireStandaloneQaEntry();return ReadBuild(System.Reflection.Assembly.GetEntryAssembly(),length);}
  internal static void RequireGeneralHost(string commit){
   Require(QaAdapterConnected);var own=typeof(DevelopmentRecoveryQaHost).Assembly;
   if(Object.ReferenceEquals(own,System.Reflection.Assembly.GetEntryAssembly())){ReadController(commit);return;}
   // 일반 library 역할도 고정한다. role2 GW image를 DLL로 로드해 일반 host로 바꾸지 않는다.
   byte[] data=ReadBuild(own,41);Require(data[0]==3&&Encoding.ASCII.GetString(data,1,40)==commit);
  }
  internal static QaFixedImageSpec ReadController(string commit){
   Require(QaExclusiveSpawnHostConnected);byte[] data=ReadOwnBuild(73);Require(data[0]==1&&Encoding.ASCII.GetString(data,1,40)==commit);
   Require(System.Reflection.Assembly.GetEntryAssembly().Location==ControllerImage);byte[] digest=new byte[32];Buffer.BlockCopy(data,41,digest,0,32);
   int any=0;foreach(byte value in digest)any|=value;Require(any!=0);return new QaFixedImageSpec(commit,digest);
  }
  internal static QaFixedImageSpec ReadLauncherController(string commit){
   Require(QaAdapterConnected&&QaExclusiveSpawnHostConnected);byte[] data=ReadBuild(typeof(DevelopmentRecoveryQaHost).Assembly,73);
   Require(data[0]==1&&Encoding.ASCII.GetString(data,1,40)==commit);byte[] digest=new byte[32];Buffer.BlockCopy(data,41,digest,0,32);int any=0;foreach(byte item in digest)any|=item;Require(any!=0);return new QaFixedImageSpec(commit,digest);
  }
  internal static void RequireWorker(string commit){
   Require(QaExclusiveSpawnHostConnected);byte[] data=ReadOwnBuild(41);Require(data[0]==2&&Encoding.ASCII.GetString(data,1,40)==commit&&System.Reflection.Assembly.GetEntryAssembly().Location==WorkerImage);
  }
  internal void AssertSource(string commit){Require(commit==sourceCommit&&workerDigest.Length==32);}
  internal string WorkerDigestHex(){return BitConverter.ToString(workerDigest).Replace("-","").ToLowerInvariant();}
 }
 // 보고 전용 순수 wire 검사. 기존 G/W 형식 helper와 역할/step은 변경하지 않는다.
 internal static class QaReportProtocol {
  internal static void Slot(ulong value){Require(IntPtr.Size==8&&value>0&&value<=Int64.MaxValue);}
  internal static void FileTimeValue(long value){Require(value>0);try{DateTime.FromFileTimeUtc(value);}catch(ArgumentOutOfRangeException){throw Denied();}}
  internal static byte[] Hash(byte[] value){Require(value!=null);using(var hash=SHA256.Create())return hash.ComputeHash(value);}
  internal static byte[] Binding(string run,string commit,DateTime issued,DateTime until,string report,ulong slot,long fileTime){
   Require(System.Text.RegularExpressions.Regex.IsMatch(run??"",@"\Ar1-[a-z0-9][a-z0-9-]{0,47}\z")&&System.Text.RegularExpressions.Regex.IsMatch(commit??"",@"\A[a-f0-9]{40}\z")&&System.Text.RegularExpressions.Regex.IsMatch(report??"",@"\A[a-f0-9]{32}\z"));
   Require(issued.Kind==DateTimeKind.Utc&&until.Kind==DateTimeKind.Utc&&issued.Ticks>0&&until>issued&&(until-issued).TotalMinutes<=30);Slot(slot);FileTimeValue(fileTime);
   var invariant=System.Globalization.CultureInfo.InvariantCulture;
   return Hash(Encoding.ASCII.GetBytes("ANVIL.QA.C_REPORT.CHANNEL.V1|"+run+"|"+commit+"|"+issued.ToString("o",invariant)+"|"+until.ToString("o",invariant)+"|"+report+"|"+slot.ToString("x16",invariant)+"|"+fileTime.ToString(invariant)));
  }
  internal static void ValidateReady(byte[] ready,ulong parentSlot,long fileTime,DateTime issued,DateTime until){
   Require(ready!=null&&ready.Length==48&&BitConverter.IsLittleEndian);Slot(parentSlot);FileTimeValue(fileTime);
   Slot(BitConverter.ToUInt64(ready,0));Require(BitConverter.ToUInt32(ready,8)>0&&BitConverter.ToInt64(ready,12)==fileTime&&BitConverter.ToUInt64(ready,20)==parentSlot);
   long start=BitConverter.ToInt64(ready,28),end=BitConverter.ToInt64(ready,36);uint left=BitConverter.ToUInt32(ready,44);
   Require(issued.Kind==DateTimeKind.Utc&&until.Kind==DateTimeKind.Utc&&start>=issued.Ticks&&start<until.Ticks&&start<=DateTime.MaxValue.Ticks-600000000L&&end==Math.Min(until.Ticks,start+600000000L)&&left>0&&left<=60000&&left<=(end-start)/10000);
  }
  internal static long Remaining(DateTime started,DateTime deadline,DateTime lastWall,DateTime wall,long lastElapsed,long elapsed,long ceiling){
   Require(started.Kind==DateTimeKind.Utc&&deadline.Kind==DateTimeKind.Utc&&lastWall.Kind==DateTimeKind.Utc&&wall.Kind==DateTimeKind.Utc&&deadline>started&&(deadline-started).TotalMilliseconds<=60000&&wall>=started&&wall>=lastWall&&elapsed>=0&&lastElapsed>=0&&elapsed>=lastElapsed&&ceiling>0&&ceiling<=60000);
   long left=Math.Min(ceiling,Math.Min(60000-elapsed,(deadline.Ticks-wall.Ticks)/10000));Require(left>0);return left;
  }
  internal static long AdoptRemaining(DateTime childStarted,DateTime lastWall,DateTime now,DateTime parentStart,DateTime parentEnd,long before,long elapsed,uint offered){
   Require(childStarted.Kind==DateTimeKind.Utc&&lastWall.Kind==DateTimeKind.Utc&&now.Kind==DateTimeKind.Utc&&parentStart.Kind==DateTimeKind.Utc&&parentEnd.Kind==DateTimeKind.Utc);
   Require(parentStart<=childStarted&&childStarted<=lastWall&&now>=lastWall&&parentEnd>now&&parentEnd>parentStart&&(parentEnd-parentStart).TotalMilliseconds<=60000&&elapsed>=0&&elapsed<60000&&before>0&&before<=60000&&offered>0&&offered<=60000&&offered<=(parentEnd.Ticks-parentStart.Ticks)/10000);
   long available=Math.Min(before,Math.Min((long)offered-elapsed,(parentEnd.Ticks-now.Ticks)/10000));Require(available>0&&available<=60000-elapsed);return available;
  }
  internal static byte[] End(byte[] payload,int count){
   Require(payload!=null&&payload.Length>0&&payload.Length<=16384&&count==(payload.Length+4047)/4048&&count>=1&&count<=5);
   byte[] end=new byte[40];Buffer.BlockCopy(BitConverter.GetBytes((uint)payload.Length),0,end,0,4);Buffer.BlockCopy(BitConverter.GetBytes((uint)count),0,end,4,4);Buffer.BlockCopy(Hash(payload),0,end,8,32);return end;
  }
 }
 internal sealed class QaReportCollectorState {
  readonly byte[] binding,ready;readonly List<byte> bytes=new List<byte>();int step,chunks,lastSize;bool ended,failed;
  internal QaReportCollectorState(byte[] correlation,byte[] bootstrap){Require(correlation!=null&&correlation.Length==32&&bootstrap!=null&&bootstrap.Length==48);binding=(byte[])correlation.Clone();ready=(byte[])bootstrap.Clone();}
  internal void Hello(byte[] frame){try{Require(!failed&&step==0&&QaFixedPayload(frame,4,1,1,binding).Length==0);step=1;}catch{failed=true;throw;}}
  internal void Bootstrap(byte[] frame){try{Require(!failed&&step==1&&QaEqualBytes(QaFixedPayload(frame,4,6,2,binding),QaReportProtocol.Hash(ready)));step=2;}catch{failed=true;throw;}}
  internal void Data(byte[] frame){try{Require(!failed&&!ended&&step==2&&chunks<5&&(chunks==0||lastSize==4048));byte[] data=QaFixedPayload(frame,4,3,(uint)(chunks+3),binding);Require(data.Length>0&&data.Length<=4048&&bytes.Count<=16384-data.Length);bytes.AddRange(data);lastSize=data.Length;chunks++;}catch{failed=true;throw;}}
  internal byte[] End(byte[] frame){try{Require(!failed&&!ended&&step==2&&chunks>0);byte[] data=bytes.ToArray(),end=QaFixedPayload(frame,4,4,(uint)(chunks+3),binding);Require(QaEqualBytes(end,QaReportProtocol.End(data,chunks)));ended=true;return data;}catch{failed=true;throw;}}
 }
 internal sealed class QaStandaloneBudget {
  readonly Stopwatch clock=Stopwatch.StartNew();readonly int ownerThread=Environment.CurrentManagedThreadId;DateTime started,deadline,lastWall;long lastElapsed,totalLimit=60000,lastRemaining=60000;bool adopted,faulted;
  internal sealed class CloseObservation {
   internal readonly KernelHandle Original;internal readonly IntPtr Raw;internal bool Completed,Attempted,Succeeded,ExceptionObserved;
   internal CloseObservation(KernelHandle original){Original=original;Raw=original.DangerousGetHandle();}
  }
  readonly List<CloseObservation> closeObservations=new List<CloseObservation>();
  internal QaStandaloneBudget(DateTime issued,DateTime until,bool parent){DateTime now=DateTime.UtcNow;Require(issued.Kind==DateTimeKind.Utc&&until.Kind==DateTimeKind.Utc&&now>=issued&&now<until&&now.Ticks<=DateTime.MaxValue.Ticks-600000000L);started=now;deadline=new DateTime(Math.Min(until.Ticks,now.Ticks+600000000L),DateTimeKind.Utc);lastWall=now;adopted=parent;}
  internal DateTime Started{get{return started;}}internal DateTime Deadline{get{return deadline;}}
  internal long Remaining(){return ObserveSample(DateTime.UtcNow,clock.ElapsedMilliseconds);}
  // 실제 Remaining과 미래 순수 반례가 같은 영구 실패 latch를 소비한다. 재개/허가를 발급하지 않는다.
  internal long ObserveSample(DateTime now,long elapsed){
   try{Require(!faulted&&Environment.CurrentManagedThreadId==ownerThread);long left=QaReportProtocol.Remaining(started,deadline,lastWall,now,lastElapsed,elapsed,Math.Min(lastRemaining,totalLimit-elapsed));lastWall=now;lastElapsed=elapsed;lastRemaining=left;return left;}
   catch{faulted=true;throw;}
  }
  internal void Adopt(byte[] ready){
   try{Require(!faulted&&!adopted&&ready!=null&&ready.Length==48);long before=Remaining(),elapsed=clock.ElapsedMilliseconds;DateTime now=DateTime.UtcNow;DateTime parentStart=new DateTime(BitConverter.ToInt64(ready,28),DateTimeKind.Utc),parentEnd=new DateTime(BitConverter.ToInt64(ready,36),DateTimeKind.Utc);long available=QaReportProtocol.AdoptRemaining(started,lastWall,now,parentStart,parentEnd,before,elapsed,BitConverter.ToUInt32(ready,44));totalLimit=elapsed+available;deadline=parentEnd;started=parentStart;lastWall=now;lastElapsed=elapsed;lastRemaining=available;adopted=true;Remaining();}
   catch{faulted=true;throw;}
  }
  internal CloseObservation BeginCloseObservation(KernelHandle handle){
   try{Remaining();Require(handle!=null&&!handle.IsInvalid&&!handle.IsClosed&&closeObservations.Count<MaxRetainedHandles);var receipt=new CloseObservation(handle);closeObservations.Add(receipt);return receipt;}
   catch{faulted=true;throw;}
  }
  internal void CompleteCloseObservation(CloseObservation receipt,bool attempted,bool succeeded,bool exceptionObserved){
   try{Require(!faulted&&Environment.CurrentManagedThreadId==ownerThread&&receipt!=null&&closeObservations.Contains(receipt)&&!receipt.Completed);receipt.Attempted=attempted;receipt.Succeeded=succeeded;receipt.ExceptionObserved=exceptionObserved;receipt.Completed=true;Require(attempted&&succeeded&&!exceptionObserved);}
   catch{faulted=true;throw;}
  }
  internal void CloseOriginal(KernelHandle handle){
   Remaining();if(handle==null||handle.IsInvalid)return;
   if(handle.IsClosed){if(!handle.CloseAttempted||!handle.CloseSucceeded||handle.CloseExceptionObserved){faulted=true;throw Denied();}return;}
   CloseObservation receipt=BeginCloseObservation(handle);
   try{handle.Dispose();}catch{CompleteCloseObservation(receipt,handle.CloseAttempted,handle.CloseSucceeded,true);throw;}
   // SafeHandle.ReleaseHandle은 false/예외를 삼킬 수 있다. Dispose 예외 유무로 합격시키지 않는다.
   CompleteCloseObservation(receipt,handle.CloseAttempted,handle.CloseSucceeded,handle.CloseExceptionObserved);
  }
 }

 // 기존 private 보고 bytes의 순수 정보 대조다. peer/origin/OS 소유/ACK/완료 권위를 발급하지 않는다.
 // Capture self-check와 원 collector가 동일 strict decoder를 사용한다. 외부 facade에는 원문 getter가 없다.
 internal static class QaStandaloneReportPayload {
  const int MaxBytes=16384,RowCount=9,MaxFields=8,MaxCodeUnits=256;
  sealed class Reader {
   readonly byte[] payload;int offset;
   internal Reader(byte[] bytes){Require(bytes!=null&&bytes.Length<=MaxBytes);payload=bytes;}
   void Remaining(int count){Require(count>=0&&offset>=0&&offset<=payload.Length&&count<=payload.Length-offset);}
   internal uint UInt32(){
    Remaining(4);uint value=0;for(int index=0;index<4;index++)value|=((uint)payload[offset+index])<<(index*8);
    offset=checked(offset+4);return value;
   }
   internal long Int64(){
    Remaining(8);ulong value=0;for(int index=0;index<8;index++)value|=((ulong)payload[offset+index])<<(index*8);
    offset=checked(offset+8);return unchecked((long)value);
   }
   internal string Text(){
    uint length=UInt32();Require(length<=MaxCodeUnits);int count=checked((int)length),byteCount=checked(count*2);Remaining(byteCount);
    // 한도와 remaining 대조 이후에만 유한 char 배열을 만든다. 고립 surrogate도 치환하지 않는다.
    char[] value=new char[count];for(int index=0;index<count;index++)value[index]=(char)(payload[offset+index*2]|(payload[offset+index*2+1]<<8));
    offset=checked(offset+byteCount);return new string(value);
   }
   internal void End(){Require(offset==payload.Length);}
  }
  internal static string[][] Decode(byte[] payload,string run,string commit,DateTime issued,DateTime until,string reportId){
   Require(run!=null&&run.Length<=MaxCodeUnits&&commit!=null&&commit.Length<=MaxCodeUnits&&reportId!=null&&reportId.Length<=MaxCodeUnits);
   Require(issued.Kind==DateTimeKind.Utc&&until.Kind==DateTimeKind.Utc&&issued.Ticks>0&&until>issued);
   var reader=new Reader(payload);Require(String.Equals(reader.Text(),"ANVIL.QA.C_REPORT.V1",StringComparison.Ordinal)&&reader.UInt32()==1);
   Require(String.Equals(reader.Text(),run,StringComparison.Ordinal)&&String.Equals(reader.Text(),commit,StringComparison.Ordinal));
   long issuedTicks=reader.Int64(),untilTicks=reader.Int64();
   Require(issuedTicks>0&&issuedTicks<=DateTime.MaxValue.Ticks&&untilTicks>issuedTicks&&untilTicks<=DateTime.MaxValue.Ticks&&issuedTicks==issued.Ticks&&untilTicks==until.Ticks);
   Require(String.Equals(reader.Text(),reportId,StringComparison.Ordinal)&&reader.UInt32()==RowCount);
   var rows=new string[RowCount][];
   for(int row=0;row<RowCount;row++){uint count=reader.UInt32();Require(count<=MaxFields);rows[row]=new string[(int)count];for(int field=0;field<(int)count;field++)rows[row][field]=reader.Text();}
   reader.End();return rows;
  }
  internal static void ValidateOriginal(byte[] payload,string run,string commit,DateTime issued,DateTime until,string reportId,string[][] rows){
   Require(rows!=null&&rows.Length==RowCount);
   foreach(string[] row in rows){Require(row!=null&&row.Length<=MaxFields);foreach(string value in row)Require(value!=null&&value.Length<=MaxCodeUnits);}
   string[][] decoded=Decode(payload,run,commit,issued,until,reportId);
   for(int row=0;row<RowCount;row++){Require(decoded[row].Length==rows[row].Length);for(int field=0;field<rows[row].Length;field++)Require(String.Equals(decoded[row][field],rows[row][field],StringComparison.Ordinal));}
  }
 }

 // 보고 전용 I/O owner. 완료되지 않은 OVERLAPPED/event/buffer/pipe는 같은 객체에 보존한다.
 sealed class QaReportIo {
  static readonly List<QaReportIo> retained=new List<QaReportIo>();
  internal readonly QaStandaloneBudget budget;readonly int thread=Environment.CurrentManagedThreadId;
  internal KernelHandle Pipe;KernelHandle signal;IntPtr data,overlapped;bool pending,failed,closed,unknown,kept;int bytesUsed;uint sent,received;
  internal QaReportIo(QaStandaloneBudget source){Require(source!=null);budget=source;}
  void Check(){budget.Remaining();Require(Environment.CurrentManagedThreadId==thread&&!closed&&!unknown);}
  void Keep(){if(!kept){lock(retained)retained.Add(this);kept=true;}}
  internal void OpenServer(string report,SecurityIdentifier owner){
   Check();Require(Pipe==null&&owner!=null);
   var acl=new RawAcl(2,2);acl.InsertAce(0,new CommonAce(AceFlags.None,AceQualifier.AccessAllowed,0x1f01ff,owner,false,null));acl.InsertAce(1,new CommonAce(AceFlags.None,AceQualifier.AccessAllowed,0x1f01ff,new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null),false,null));
   var descriptor=new RawSecurityDescriptor(ControlFlags.DiscretionaryAclPresent|ControlFlags.DiscretionaryAclProtected,owner,owner,null,acl);
   byte[] bytes=new byte[descriptor.BinaryLength];descriptor.GetBinaryForm(bytes,0);IntPtr security=Marshal.AllocHGlobal(bytes.Length);
   try{Marshal.Copy(bytes,0,security,bytes.Length);var attributes=new QaSecurityAttributes{Size=(uint)Marshal.SizeOf(typeof(QaSecurityAttributes)),Descriptor=security,Inherit=0};budget.Remaining();Pipe=CreateNamedPipeW(Name(report),0x3u|0x40000000u|0x80000u,0x4u|0x2u|0x8u,1,4096,4096,0,ref attributes);ValidatePipe();}
   catch{failed=true;Keep();throw;}finally{Marshal.FreeHGlobal(security);Array.Clear(bytes,0,bytes.Length);}
  }
  static string Name(string report){Require(System.Text.RegularExpressions.Regex.IsMatch(report??"",@"\A[a-f0-9]{32}\z"));return @"\\.\pipe\anvil-v3-qa-report-"+report;}
  internal void OpenClient(string report){
   Check();Require(Pipe==null);Pipe=CreateFileW(Name(report),0xc0000000u,0,IntPtr.Zero,3,0x40000000u,IntPtr.Zero);ValidatePipe();uint mode=2;budget.Remaining();Require(SetNamedPipeHandleState(Pipe,ref mode,IntPtr.Zero,IntPtr.Zero));
  }
  void ValidatePipe(){Require(Pipe!=null&&!Pipe.IsInvalid&&GetFileType(Pipe)==3);uint flags;Require(GetHandleInformation(Pipe,out flags)&&flags==0);Check();}
  void ReleaseTerminal(){
   Require(!pending);Check();
   if(signal!=null){budget.CloseOriginal(signal);Require(signal.CloseAttempted&&signal.CloseSucceeded);signal=null;}
   if(data!=IntPtr.Zero){Marshal.FreeHGlobal(data);data=IntPtr.Zero;}if(overlapped!=IntPtr.Zero){Marshal.FreeHGlobal(overlapped);overlapped=IntPtr.Zero;}
  }
  static bool TerminalError(int error){return error==995||error==109||error==232||error==234;}
  byte[] Io(int op,byte[] outgoing,bool eof){
   Check();Require(!failed&&!pending&&signal==null&&data==IntPtr.Zero&&overlapped==IntPtr.Zero&&(op==0||op==1||op==2));bool terminal=false;uint count=0;
   try{
    signal=CreateEventW(IntPtr.Zero,true,false,null);Require(signal!=null&&!signal.IsInvalid);uint flags;Require(GetHandleInformation(signal,out flags)&&flags==0);
    overlapped=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(QaOverlapped)));Marshal.StructureToPtr(new QaOverlapped{Event=signal.DangerousGetHandle()},overlapped,false);
    if(op!=0){data=Marshal.AllocHGlobal(4096);if(outgoing!=null)Marshal.Copy(outgoing,0,data,outgoing.Length);}
    Check();pending=true;bool ok=op==0?ConnectNamedPipe(Pipe,overlapped):op==1?ReadQaPipe(Pipe,data,4096,out count,overlapped):WriteQaPipe(Pipe,data,(uint)outgoing.Length,out count,overlapped);
    int error=ok?0:Marshal.GetLastWin32Error();
    if(op==0&&!ok&&error==535){pending=false;terminal=true;return new byte[0];}
    if(!ok&&error!=997){pending=false;terminal=true;if(eof&&(error==109||error==232))return null;throw Denied();}
    if(ok){pending=false;terminal=true;}else{
     while(pending){
      Check();uint wait=WaitForSingleObject(signal,(uint)Math.Min(25,budget.Remaining()));Require(wait==0||wait==258);
      ok=GetOverlappedResult(Pipe,overlapped,out count,false);error=ok?0:Marshal.GetLastWin32Error();
      if(ok||TerminalError(error)){pending=false;terminal=true;break;}Require(error==996);
     }
    }
    Check();if(!ok){if(eof&&(error==109||error==232))return null;throw Denied();}
    if(op==0)return new byte[0];
    if(op==2){Require(count==outgoing.Length);return new byte[0];}
    if(eof){Require(count==0);return null;}
    Require(count>=48&&count<=4096);byte[] frame=new byte[(int)count];Marshal.Copy(data,frame,0,frame.Length);return frame;
   }catch{failed=true;Keep();throw;}
   finally{if(terminal&&!pending)try{ReleaseTerminal();}catch{unknown=true;Keep();}}
  }
  internal void Connect(){Io(0,null,false);}
  internal void Send(byte role,byte op,uint sequence,byte[] binding,byte[] body){
   Require(sequence==sent+1&&sequence<=8);byte[] frame=QaFixedFrame(role,op,sequence,binding,body);Require(bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;sent=sequence;Io(2,frame,false);Require(!unknown);
  }
  internal byte[] Receive(byte role,byte op,uint sequence,byte[] binding){
   byte[] frame=ReceiveFrame();QaFixedPayload(frame,role,op,sequence,binding);Require(sequence==received);return frame;
  }
  internal byte[] ReceiveFrame(){
   byte[] frame=Io(1,null,false);Require(!unknown&&received<8&&bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;received++;Require(BitConverter.ToUInt32(frame,8)==received);return frame;
  }
  internal void RequireEofAfterAck(){Io(1,null,true);Require(!unknown);}
  internal bool Close(){
   if(closed)return !unknown;
   try{
    Check();
    if(pending){budget.Remaining();CancelIoEx(Pipe,overlapped);while(pending){budget.Remaining();uint count;bool done=GetOverlappedResult(Pipe,overlapped,out count,false);int error=done?0:Marshal.GetLastWin32Error();if(done||TerminalError(error)){pending=false;break;}Require(error==996);uint wait=WaitForSingleObject(signal,(uint)Math.Min(25,budget.Remaining()));Require(wait==0||wait==258);}}
    ReleaseTerminal();Check();if(Pipe!=null){budget.CloseOriginal(Pipe);Require(Pipe.IsInvalid||Pipe.CloseAttempted&&Pipe.CloseSucceeded);}closed=true;return true;
   }catch{unknown=true;Keep();return false;}
  }
 }
 static void QaExactProcessAccess(KernelHandle handle,uint expected){
  IntPtr data=Marshal.AllocHGlobal(1024);try{uint returned;Require(NtQueryObject(handle,0,data,1024,out returned)==0&&returned>=8&&returned<=1024&&unchecked((uint)Marshal.ReadInt32(data,4))==expected);}finally{Marshal.FreeHGlobal(data);}
 }
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetNamedPipeServerProcessId(KernelHandle pipe,out uint pid);
 // C는 READY의 raw slot을 비소유 view로 검증한 뒤에만 observer를 채택한다.
 sealed class QaReportClient {
  readonly QaStandalonePinRun original;readonly string report;readonly ulong parentSlot;readonly long launcherTime;readonly byte[] binding;readonly QaReportIo io;
  KernelHandle observer;uint launcherPid;bool attempted,ready,reportAttempted,acked;SecurityIdentifier owner;
  internal QaReportClient(QaStandalonePinRun run,string id,ulong slot,long fileTime){original=run;report=id;parentSlot=slot;launcherTime=fileTime;binding=QaReportProtocol.Binding(run.RunId,run.Commit,run.Issued,run.Until,id,slot,fileTime);io=new QaReportIo(run.budget);}
  void Peer(KernelHandle handle,uint pid){
   original.RequireCurrentBudget();uint flags,server;Require(GetHandleInformation(handle,out flags)&&flags==0);QaExactProcessAccess(handle,0x101000u);
   Require(GetProcessId(handle)==pid&&WaitForSingleObject(handle,0)==258&&GetNamedPipeServerProcessId(io.Pipe,out server)&&server==pid);
   FileTime created,ended,kernel,user;Require(GetProcessTimes(handle,out created,out ended,out kernel,out user)&&created.Ticks==launcherTime);OwnedRuntime.CheckOwner(handle,owner);original.RequireCurrentBudget();
  }
  internal void Handshake(){
   Require(!attempted);attempted=true;original.RequireCurrentBudget();using(var identity=WindowsIdentity.GetCurrent())owner=identity.User;Require(owner!=null);
   io.OpenClient(report);io.Send(4,1,1,binding,new byte[0]);
   byte[] frame=io.Receive(5,2,1,binding),bootstrap=QaFixedPayload(frame,5,2,1,binding);QaReportProtocol.ValidateReady(bootstrap,parentSlot,launcherTime,original.Issued,original.Until);
   long slot=checked((long)BitConverter.ToUInt64(bootstrap,0));launcherPid=BitConverter.ToUInt32(bootstrap,8);
   using(var view=new KernelHandle(new IntPtr(slot),false)){Peer(view,launcherPid);original.budget.Adopt(bootstrap);Peer(view,launcherPid);}
   // 검증 전 raw slot을 소유 close하지 않는다. 검증 후 원 run이 계속 참조한다.
   observer=new KernelHandle(new IntPtr(slot));Peer(observer,launcherPid);io.Send(4,6,2,binding,QaReportProtocol.Hash(bootstrap));Peer(observer,launcherPid);ready=true;
  }
  internal void SendOriginal(byte[] payload){
   Require(ready&&!reportAttempted);reportAttempted=true;Peer(observer,launcherPid);int offset=0,chunks=0;
   while(offset<payload.Length){Peer(observer,launcherPid);int size=Math.Min(4048,payload.Length-offset);byte[] chunk=new byte[size];Buffer.BlockCopy(payload,offset,chunk,0,size);io.Send(4,3,(uint)(chunks+3),binding,chunk);offset+=size;chunks++;Peer(observer,launcherPid);}
   byte[] end=QaReportProtocol.End(payload,chunks);io.Send(4,4,(uint)(chunks+3),binding,end);Peer(observer,launcherPid);
   byte[] acknowledgement=QaFixedPayload(io.Receive(5,5,2,binding),5,5,2,binding);Require(QaEqualBytes(end,acknowledgement));Peer(observer,launcherPid);acked=true;
  }
  internal bool CloseAfterReport(){
   try{original.RequireCurrentBudget();Require(acked);if(!io.Close())return false;original.RequireCurrentBudget();original.CloseOriginal(observer);return observer.CloseAttempted&&observer.CloseSucceeded;}catch{return false;}
  }
 }
 // 원 launcher만 C Process/Thread/Job/image/observer 및 collector 자료를 소유한다.
 // 실패한 CreateProcess 출력은 진단 원문이며 유효 handle 소유가 아니다.
 internal sealed class QaFailedCreateOutput {
  internal readonly IntPtr Process,Thread;internal readonly uint Pid,Tid;internal readonly bool NativeCallFailed=true;
  internal QaFailedCreateOutput(IntPtr process,IntPtr thread,uint pid,uint tid){Process=process;Thread=thread;Pid=pid;Tid=tid;}
  internal bool HasUnconfirmedOutput{get{return Process!=IntPtr.Zero||Thread!=IntPtr.Zero||Pid!=0||Tid!=0;}}
  internal void RequireNoUnconfirmedOutput(){Require(!HasUnconfirmedOutput);}
 }
 internal sealed class QaStandaloneLauncher {
  static QaStandaloneLauncher original;readonly string run,commit,expectedHash,report;readonly DateTime issued,until;readonly int thread=Environment.CurrentManagedThreadId;internal readonly QaStandaloneBudget budget;
  readonly List<KernelHandle> pins=new List<KernelHandle>();readonly List<ProcessInformation> children=new List<ProcessInformation>();readonly List<KernelHandle> copies=new List<KernelHandle>();
  QaReportIo io;KernelHandle job,observer;ProcessInformation child;SecurityIdentifier owner;QaFixedImageSpec imageSpec;ulong observerSlot;long launcherTime;uint launcherPid;IntPtr remoteObserver,unconfirmedLocalCopy;QaFailedCreateOutput failedCreateOutput;bool remoteCopied,createUnknown,started,cleanupAttempted,collected,acknowledged,exitObserved,eofObserved,closed;string state="NOT_STARTED";byte[] binding,retainedPayload;string[][] retainedRows;uint exitCode;
  QaStandaloneLauncher(string id,string sha,DateTime from,DateTime to,string hash){run=id;commit=sha;issued=from;until=to;expectedHash=hash;report=Guid.NewGuid().ToString("N");budget=new QaStandaloneBudget(from,to,true);}
  static void RequireExternalExactTrust(){throw Denied();} // 외부 exact C/launcher 실행 권위는 아직 미연결이다.
  internal static QaStandaloneLauncher Create(string id,string sha,DateTime from,DateTime to,string hash){
   Require(QaAdapterConnected&&QaExclusiveSpawnHostConnected);RequireExternalExactTrust();
   Require(System.Text.RegularExpressions.Regex.IsMatch(id??"",@"\Ar1-[a-z0-9][a-z0-9-]{0,47}\z")&&System.Text.RegularExpressions.Regex.IsMatch(sha??"",@"\A[a-f0-9]{40}\z")&&System.Text.RegularExpressions.Regex.IsMatch(hash??"",@"\A[A-F0-9]{64}\z"));
   Require(from.Kind==DateTimeKind.Utc&&to.Kind==DateTimeKind.Utc&&to>from&&(to-from).TotalMinutes<=30);
   var value=new QaStandaloneLauncher(id,sha,from,to,hash);Require(System.Threading.Interlocked.CompareExchange(ref original,value,null)==null);return value;
  }
  void Current(){Require(Object.ReferenceEquals(original,this)&&Environment.CurrentManagedThreadId==thread);budget.Remaining();}
  void PinController(){
   Current();imageSpec=QaFixedImageSpec.ReadLauncherController(commit);KernelHandle at=CreateFileW(@"\\?\D:\",ReadControl|ReadAttributes|Synchronize|0x20u,ShareRead|ShareWrite,IntPtr.Zero,3,BackupSemantics|OpenReparse,IntPtr.Zero);pins.Add(at);Read(at,@"D:\",true);RequireNtfs(at);
   string path=@"D:\";string[] names=QaFixedImageSpec.ControllerImage.Substring(3).Split('\\');
   for(int i=0;i<names.Length;i++){Current();path=Path.Combine(path,names[i]);at=Relative(at,names[i],i<names.Length-1,false,owner);pins.Add(at);Read(at,path,i<names.Length-1);if(path.StartsWith(DataRoot,StringComparison.Ordinal))Security(at,owner,true);}
   Fact before=Read(at,path,false);Require(before.Size>0&&before.Size<=4194304);
   using(var view=new SafeFileHandle(at.DangerousGetHandle(),false))using(var file=new FileStream(view,FileAccess.Read))Require(BitConverter.ToString(QaReportProtocol.Hash(ReadImage(file,before.Size))).Replace("-","")==expectedHash);
   Require(Same(before,Read(at,path,false)));Current();
  }
  static byte[] ReadImage(FileStream file,long length){byte[] value=new byte[checked((int)length)];int offset=0;while(offset<value.Length){int count=file.Read(value,offset,value.Length-offset);Require(count>0);offset+=count;}Require(file.ReadByte()==-1);return value;}
  KernelHandle OwnSuccessfulCopy(bool copied,IntPtr raw){
   if(!copied||raw.ToInt64()<=0){unconfirmedLocalCopy=raw;createUnknown|=raw!=IntPtr.Zero;throw Denied();}
   var owned=new KernelHandle(raw);copies.Add(owned);return owned;
  }
  void PrepareOriginal(){
   Current();using(var identity=WindowsIdentity.GetCurrent())owner=identity.User;Require(owner!=null);PinController();
   using(var self=new KernelHandle(GetCurrentProcess(),false)){IntPtr raw;bool copied=DuplicateQaFromChild(self,GetCurrentProcess(),GetCurrentProcess(),out raw,0x101000u,false,0);observer=OwnSuccessfulCopy(copied,raw);}
   Current();uint flags;Require(GetHandleInformation(observer,out flags)&&flags==0);QaExactProcessAccess(observer,0x101000u);launcherPid=GetProcessId(observer);Require(launcherPid>0);FileTime created,ended,kernel,user;Require(GetProcessTimes(observer,out created,out ended,out kernel,out user));launcherTime=created.Ticks;QaReportProtocol.FileTimeValue(launcherTime);observerSlot=checked((ulong)observer.DangerousGetHandle().ToInt64());QaReportProtocol.Slot(observerSlot);
   binding=QaReportProtocol.Binding(run,commit,issued,until,report,observerSlot,launcherTime);io=new QaReportIo(budget);io.OpenServer(report,owner);
   Current();job=CreateJobObjectW(IntPtr.Zero,null);Require(job!=null&&!job.IsInvalid&&GetHandleInformation(job,out flags)&&flags==0);
   // 실제 QA max2를 늘리지 않는다. C/G/W 총수 차이는 별도 미채택 실행 경계다.
   var limits=new ExtendedLimits{Basic=new BasicLimits{Flags=0x2000u|0x8u,ActiveProcesses=2}};uint size=(uint)Marshal.SizeOf(typeof(ExtendedLimits));Require(SetInformationJobObject(job,9,ref limits,size));IntPtr check=Marshal.AllocHGlobal((int)size);
   try{uint returned;Require(QueryInformationJobObject(job,9,check,size,out returned)&&returned==size);var actual=(ExtendedLimits)Marshal.PtrToStructure(check,typeof(ExtendedLimits));Require(actual.Basic.Flags==limits.Basic.Flags&&actual.Basic.ActiveProcesses==2);}finally{Marshal.FreeHGlobal(check);}Require(Active()==0);
  }
  int Active(){
   Current();IntPtr data=Marshal.AllocHGlobal(8+2*IntPtr.Size);try{uint returned;Require(QueryInformationJobObject(job,3,data,(uint)(8+2*IntPtr.Size),out returned)&&returned>=8&&returned<=8+2*IntPtr.Size);int count=Marshal.ReadInt32(data),listed=Marshal.ReadInt32(data,4);Require(count>=0&&count<=2&&listed==count);for(int i=0;i<listed;i++)Require(child!=null&&Marshal.ReadIntPtr(data,8+i*IntPtr.Size).ToInt64()==child.Pid);return count;}finally{Marshal.FreeHGlobal(data);}
  }
  void Peer(bool pipe){
   Current();Require(child!=null&&children.Contains(child)&&GetProcessId(child.Process)==child.Pid&&WaitForSingleObject(child.Process,0)==258);uint flags;Require(GetHandleInformation(child.Process,out flags)&&flags==0&&GetHandleInformation(child.Thread,out flags)&&flags==0);
   FileTime created,ended,kernel,user;Require(GetProcessTimes(child.Process,out created,out ended,out kernel,out user)&&created.Ticks==child.Created);OwnedRuntime.CheckOwner(child.Process,owner);bool member;Require(IsProcessInJob(child.Process,job,out member)&&member);
   var actual=new StringBuilder(8192);uint size=8192;Require(QueryFullProcessImageNameW(child.Process,0,actual,ref size)&&actual.ToString()==QaFixedImageSpec.ControllerImage);
   if(pipe){uint pid;Require(GetNamedPipeClientProcessId(io.Pipe,out pid)&&pid==child.Pid);}Current();
  }
  void SpawnOriginal(){
   Current();Require(child==null&&!createUnknown);IntPtr list=IntPtr.Zero,value=IntPtr.Zero,environment=IntPtr.Zero;bool initialized=false;
   try{
    UIntPtr size=UIntPtr.Zero;bool first=InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);Require(!first&&Marshal.GetLastWin32Error()==122&&size.ToUInt64()>0&&size.ToUInt64()<=1048576);
    list=Marshal.AllocHGlobal((int)size.ToUInt64());Require(InitializeProcThreadAttributeList(list,1,0,ref size));initialized=true;value=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(value,job.DangerousGetHandle());Require(UpdateProcThreadAttribute(list,0,new UIntPtr(0x2000d),value,new UIntPtr((uint)IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
    environment=Marshal.StringToHGlobalUni("DOTNET_EnableDiagnostics=0\0SystemRoot=C:\\Windows\0WINDIR=C:\\Windows\0\0");var startup=new StartupEx{Startup=new StartupInfo{Size=(uint)Marshal.SizeOf(typeof(StartupEx))},Attributes=list};
    var invariant=System.Globalization.CultureInfo.InvariantCulture;string args=" CHILD_PIN_LIFETIME "+run+" "+commit+" "+issued.ToString("o",invariant)+" "+until.ToString("o",invariant)+" "+report+" "+observerSlot.ToString("x16",invariant)+" "+launcherTime.ToString(invariant);
    DateTime requested=DateTime.UtcNow;Current();NativeProcessInformation raw;bool ok=CreateProcessW(QaFixedImageSpec.ControllerImage,new StringBuilder("\""+QaFixedImageSpec.ControllerImage+"\""+args),IntPtr.Zero,IntPtr.Zero,false,0x4u|0x80000u|0x8000000u|0x400u,environment,QaFixedImageSpec.ArtifactRoot,ref startup,out raw);
    if(!ok){failedCreateOutput=new QaFailedCreateOutput(raw.Process,raw.Thread,raw.Pid,raw.Tid);createUnknown=failedCreateOutput.HasUnconfirmedOutput;throw Denied();}
    child=new ProcessInformation{Process=new KernelHandle(raw.Process),Thread=new KernelHandle(raw.Thread),Pid=raw.Pid};children.Add(child); // 검증보다 선등록
    Require(!child.Process.IsInvalid&&!child.Thread.IsInvalid&&child.Pid>0);FileTime begun,ended,kernel,user;Require(GetProcessTimes(child.Process,out begun,out ended,out kernel,out user)&&begun.Ticks>=requested.ToFileTimeUtc()&&begun.Ticks<until.ToFileTimeUtc());child.Created=begun.Ticks;Peer(false);Require(Active()==1);
    remoteCopied=DuplicateQaIntoChild(GetCurrentProcess(),observer,child.Process,out remoteObserver,0x101000u,false,0);Require(remoteCopied);QaReportProtocol.Slot(checked((ulong)remoteObserver.ToInt64()));Current();
    IntPtr rawCopy;bool copied=DuplicateQaFromChild(child.Process,remoteObserver,GetCurrentProcess(),out rawCopy,0,false,2);
    var verification=OwnSuccessfulCopy(copied,rawCopy);uint flags;Require(GetHandleInformation(verification,out flags)&&flags==0);QaExactProcessAccess(verification,0x101000u);Require(GetProcessId(verification)==launcherPid&&WaitForSingleObject(verification,0)==258);OwnedRuntime.CheckOwner(verification,owner);Require(GetProcessTimes(verification,out begun,out ended,out kernel,out user)&&begun.Ticks==launcherTime);
    Current();budget.CloseOriginal(verification);Require(verification.CloseAttempted&&verification.CloseSucceeded);Peer(false);Current();Require(ResumeThread(child.Thread)==1);
   }finally{if(initialized)DeleteProcThreadAttributeList(list);if(list!=IntPtr.Zero)Marshal.FreeHGlobal(list);if(value!=IntPtr.Zero)Marshal.FreeHGlobal(value);if(environment!=IntPtr.Zero)Marshal.FreeHGlobal(environment);}
  }
  byte[] Bootstrap(){
   Current();Require(remoteCopied);byte[] result=new byte[48];Buffer.BlockCopy(BitConverter.GetBytes(checked((ulong)remoteObserver.ToInt64())),0,result,0,8);Buffer.BlockCopy(BitConverter.GetBytes(launcherPid),0,result,8,4);Buffer.BlockCopy(BitConverter.GetBytes(launcherTime),0,result,12,8);Buffer.BlockCopy(BitConverter.GetBytes(observerSlot),0,result,20,8);Buffer.BlockCopy(BitConverter.GetBytes(budget.Started.Ticks),0,result,28,8);Buffer.BlockCopy(BitConverter.GetBytes(budget.Deadline.Ticks),0,result,36,8);Buffer.BlockCopy(BitConverter.GetBytes(checked((uint)budget.Remaining())),0,result,44,4);QaReportProtocol.ValidateReady(result,observerSlot,launcherTime,issued,until);return result;
  }
  void Collect(){
   io.Connect();Peer(true);byte[] hello=io.Receive(4,1,1,binding);Peer(true);byte[] ready=Bootstrap();var collector=new QaReportCollectorState(binding,ready);collector.Hello(hello);io.Send(5,2,1,binding,ready);Peer(true);
   collector.Bootstrap(io.Receive(4,6,2,binding));Peer(true);byte[] payload=null;
   while(payload==null){Current();Peer(true);byte[] frame=io.ReceiveFrame();Peer(true);if(frame[7]==3)collector.Data(frame);else payload=collector.End(frame);}
   // END의 원문·상관·exact Reader.End까지 검증 후 private deep 보존한다. ACK 전에 pipe EOF를 기다리지 않는다.
   string[][] rows=QaStandaloneReportPayload.Decode(payload,run,commit,issued,until,report);retainedPayload=(byte[])payload.Clone();retainedRows=new string[rows.Length][];for(int i=0;i<rows.Length;i++)retainedRows[i]=(string[])rows[i].Clone();collected=true;state="COLLECTED_NOT_OS_VERIFIED_ACK_UNCONFIRMED";
   Peer(true);io.Send(5,5,2,binding,QaReportProtocol.End(retainedPayload,(retainedPayload.Length+4047)/4048));acknowledged=true;state="COLLECTED_NOT_OS_VERIFIED";Current();
  }
  internal string[] Execute(){
   Current();Require(!started);started=true;
   try{PrepareOriginal();SpawnOriginal();Collect();}
   catch{state=collected?"COLLECTED_NOT_OS_VERIFIED_ACK_UNCONFIRMED":"REPORT_UNCONFIRMED_PRESERVED";}
   finally{Cleanup();}
   return Snapshot();
  }
  internal string[] Cleanup(){
   Require(Environment.CurrentManagedThreadId==thread);if(cleanupAttempted)return Snapshot();cleanupAttempted=true;
   try{
    Current();if(failedCreateOutput!=null)failedCreateOutput.RequireNoUnconfirmedOutput();Require(!createUnknown);
    if(child!=null){while(WaitForSingleObject(child.Process,0)==258){Current();uint wait=WaitForSingleObject(child.Process,(uint)Math.Min(25,budget.Remaining()));Require(wait==0||wait==258);}Current();Require(WaitForSingleObject(child.Process,0)==0&&GetProcessId(child.Process)==child.Pid&&GetExitCodeProcess(child.Process,out exitCode));exitObserved=true;Require(Active()==0);}
    if(acknowledged){Require(exitObserved);io.RequireEofAfterAck();eofObserved=true;}
    if(io!=null)Require(io.Close());
    foreach(var item in children){Current();budget.CloseOriginal(item.Thread);Require(item.Thread.CloseAttempted&&item.Thread.CloseSucceeded);Current();budget.CloseOriginal(item.Process);Require(item.Process.CloseAttempted&&item.Process.CloseSucceeded);}
    foreach(var copy in copies){Current();if(!copy.IsClosed){budget.CloseOriginal(copy);Require(copy.CloseAttempted&&copy.CloseSucceeded);}}
    for(int i=pins.Count-1;i>=0;i--){Current();budget.CloseOriginal(pins[i]);Require(pins[i].IsInvalid||pins[i].CloseAttempted&&pins[i].CloseSucceeded);}
    Current();if(job!=null){budget.CloseOriginal(job);Require(job.IsInvalid||job.CloseAttempted&&job.CloseSucceeded);}closed=true;
   }catch{state=collected?(acknowledged?"COLLECTED_NOT_OS_VERIFIED_CLEANUP_UNKNOWN":"COLLECTED_NOT_OS_VERIFIED_ACK_UNCONFIRMED"):"REPORT_OR_EXIT_UNCONFIRMED_PRESERVED";}
   return Snapshot();
  }
  string[] Snapshot(){return new[]{state,collected?"PRIVATE_REPORT_COLLECTED":"REPORT_NOT_COLLECTED",acknowledged?"FINAL_ACK_SENT":"ACK_UNCONFIRMED",exitObserved?"ORIGINAL_C_EXIT_"+exitCode.ToString("x8"):"ORIGINAL_C_EXIT_UNKNOWN",eofObserved?"POST_ACK_EOF_OBSERVED":"POST_ACK_EOF_NOT_OBSERVED",closed?"ORIGINAL_HANDLES_CLOSED_NOT_OS_VERIFIED":"ORIGINAL_OWNERS_PRESERVED","EXTERNAL_EXACT_TRUST_NOT_CONNECTED","NOT_ACCEPTANCE"};}
 }

 // 실제 Main의 원 실행 소유만 연결한다. 이 latch는 다른 코드의 spawn을 배제하거나 실행을 허가하지 않는다.
 // 원 실행은 실패/정리 뒤에도 같은 프로세스에서 재발급하지 않는다. 실제 독점 검증 gate는 계속 false다.
 internal sealed class QaStandalonePinRun {
  static QaStandalonePinRun original;
  internal readonly string RunId,Commit;internal readonly DateTime Issued,Until;
  readonly int ownerThread=Environment.CurrentManagedThreadId;bool hostClaimed,copiesClaimed;QaOwnedRunHost retainedHost;readonly QaFixedImageSpec imageSpec;
  readonly QaPendingStandaloneReport pendingReport;internal readonly QaStandaloneBudget budget;
  // 원 C의 producer와 같은 private report client를 보유한다. 외부 exact trust는 계속 미연결이다.
  // 숫자 argv는 correlation metadata다. 원 peer/observer 검증 이후에만 handle을 채택한다.
  sealed class QaPendingStandaloneReport {
   const int MaxBytes=16384,RowCount=9,MaxFields=8,MaxCodeUnits=256;
   readonly QaStandalonePinRun originalRun;readonly string reportId;readonly QaReportClient client;
   string[][] retainedRows;byte[] retainedPayload;bool captured,unknown;
   string state="ORIGINAL_LAUNCHER_TRUST_NOT_CONNECTED";
   internal QaPendingStandaloneReport(QaStandalonePinRun source,string id,string observerSlot,string launcherTicks){
    Require(source!=null&&System.Text.RegularExpressions.Regex.IsMatch(id??"",@"\A[a-f0-9]{32}\z")&&System.Text.RegularExpressions.Regex.IsMatch(observerSlot??"",@"\A[a-f0-9]{16}\z"));
    ulong slot;long ticks=0;
    Require(ulong.TryParse(observerSlot,System.Globalization.NumberStyles.AllowHexSpecifier,System.Globalization.CultureInfo.InvariantCulture,out slot)&&slot!=0&&
     long.TryParse(launcherTicks,System.Globalization.NumberStyles.None,System.Globalization.CultureInfo.InvariantCulture,out ticks)&&ticks>0&&launcherTicks==ticks.ToString(System.Globalization.CultureInfo.InvariantCulture));QaReportProtocol.Slot(slot);QaReportProtocol.FileTimeValue(ticks);
    originalRun=source;reportId=id;client=new QaReportClient(source,id,slot,ticks); // ctor는 metadata만 보관하며 handle 채택은 handshake 뒤다.
   }
   internal void RequireOriginalLauncher(){
    try{originalRun.RequireCurrentBudget();client.Handshake();state="ORIGINAL_REPORT_HANDSHAKE_NOT_OS_VERIFIED";}
    catch{unknown=true;state="ORIGINAL_REPORT_HANDSHAKE_UNCONFIRMED";throw;}
   }
   static void Byte(List<byte> bytes,byte value){Require(bytes.Count<MaxBytes);bytes.Add(value);}
   static void UInt32(List<byte> bytes,uint value){for(int index=0;index<4;index++)Byte(bytes,(byte)(value>>(index*8)));}
   static void Int64(List<byte> bytes,long value){for(int index=0;index<8;index++)Byte(bytes,(byte)((ulong)value>>(index*8)));}
   static void Text(List<byte> bytes,string value){
    Require(value!=null&&value.Length<=MaxCodeUnits);UInt32(bytes,(uint)value.Length);
    // Encoding.Unicode의 invalid-surrogate 치환을 피하고 UTF-16 code unit을 그대로 보존한다.
    foreach(char codeUnit in value){Byte(bytes,(byte)codeUnit);Byte(bytes,(byte)(codeUnit>>8));}
   }
   internal void Capture(QaOwnedRunHost source,string[][] snapshot){
    Require(Environment.CurrentManagedThreadId==originalRun.ownerThread&&Object.ReferenceEquals(original,originalRun)&&Object.ReferenceEquals(originalRun.retainedHost,source));
    if(captured){unknown=true;state="DUPLICATE_FINAL_REPORT_UNCONFIRMED";throw Denied();}
    captured=true;
    try{
     Require(snapshot!=null&&snapshot.Length==RowCount);var rows=new string[RowCount][];
     for(int row=0;row<RowCount;row++){
      Require(snapshot[row]!=null&&snapshot[row].Length<=MaxFields);rows[row]=new string[snapshot[row].Length];
      for(int field=0;field<rows[row].Length;field++){string value=snapshot[row][field];Require(value!=null&&value.Length<=MaxCodeUnits);rows[row][field]=value;}
     }
     // 실제 원 Snapshot 9행(빈 행 포함)을 먼저 소유한다. 이후 직렬화 실패에도 행을 지우지 않는다.
     retainedRows=rows;var bytes=new List<byte>();Text(bytes,"ANVIL.QA.C_REPORT.V1");UInt32(bytes,1);
     Text(bytes,originalRun.RunId);Text(bytes,originalRun.Commit);Int64(bytes,originalRun.Issued.Ticks);Int64(bytes,originalRun.Until.Ticks);Text(bytes,reportId);UInt32(bytes,RowCount);
     foreach(string[] row in retainedRows){UInt32(bytes,(uint)row.Length);foreach(string value in row)Text(bytes,value);}
     retainedPayload=bytes.ToArray();
     QaStandaloneReportPayload.ValidateOriginal(retainedPayload,originalRun.RunId,originalRun.Commit,originalRun.Issued,originalRun.Until,reportId,retainedRows);
     // strict self-check를 통과한 원 payload만 같은 report client로 한 번 전달한다.
     state="PRIVATE_REPORT_RETAINED_ACK_UNCONFIRMED";client.SendOriginal(retainedPayload);state="FINAL_ACK_RECEIVED_NOT_OS_VERIFIED";Require(client.CloseAfterReport());
    }catch{unknown=true;state=retainedPayload==null?"FINAL_REPORT_ENCODING_UNCONFIRMED":"PRIVATE_REPORT_RETAINED_TRANSPORT_OR_CLOSE_UNCONFIRMED";throw;}
   }
  }
  QaStandalonePinRun(string run,string sha,DateTime start,DateTime end,QaFixedImageSpec images,string reportId,string observerSlot,string launcherTicks){RunId=run;Commit=sha;Issued=start;Until=end;imageSpec=images;budget=new QaStandaloneBudget(start,end,false);pendingReport=new QaPendingStandaloneReport(this,reportId,observerSlot,launcherTicks);}
  internal static QaStandalonePinRun Begin(string run,string sha,DateTime start,DateTime end,string reportId,string observerSlot,string launcherTicks){
   Require(QaExclusiveSpawnHostConnected);RequireStandaloneQaEntry();
   Require(start.Kind==DateTimeKind.Utc&&end.Kind==DateTimeKind.Utc&&end>start&&(end-start).TotalMinutes<=30&&DateTime.UtcNow>=start&&DateTime.UtcNow<end);
   Require(System.Text.RegularExpressions.Regex.IsMatch(run??"",@"\Ar1-[a-z0-9][a-z0-9-]{0,47}\z")&&System.Text.RegularExpressions.Regex.IsMatch(sha??"",@"\A[a-f0-9]{40}\z"));
   var images=QaFixedImageSpec.ReadController(sha);var value=new QaStandalonePinRun(run,sha,start,end,images,reportId,observerSlot,launcherTicks);
   Require(System.Threading.Interlocked.CompareExchange(ref original,value,null)==null);return value;
  }
  internal void AssertOriginal(string run,string sha,DateTime start,DateTime end){
   Require(QaExclusiveSpawnHostConnected&&Object.ReferenceEquals(original,this)&&Environment.CurrentManagedThreadId==ownerThread&&run==RunId&&sha==Commit&&start==Issued&&end==Until&&DateTime.UtcNow>=Issued&&DateTime.UtcNow<Until);
   RequireStandaloneQaEntry();
  }
  internal void ClaimHost(){AssertOriginal(RunId,Commit,Issued,Until);Require(!hostClaimed&&!copiesClaimed);hostClaimed=true;}
  internal void RequireOriginalReportChannel(){AssertOriginal(RunId,Commit,Issued,Until);Require(hostClaimed&&retainedHost!=null);pendingReport.RequireOriginalLauncher();}
  internal void CloseOriginal(KernelHandle handle){budget.CloseOriginal(handle);} internal void RequireCurrentBudget(){budget.Remaining();} internal long RemainingMilliseconds(){return budget.Remaining();} internal void RetainFinalReport(QaOwnedRunHost source,string[][] snapshot){pendingReport.Capture(source,snapshot);}
  internal void RetainOriginalHost(QaOwnedRunHost host){AssertOriginal(RunId,Commit,Issued,Until);Require(hostClaimed&&!copiesClaimed&&retainedHost==null&&host!=null);retainedHost=host;}
  internal QaFixedImageSpec OriginalImageSpec(){AssertOriginal(RunId,Commit,Issued,Until);Require(hostClaimed&&retainedHost!=null&&imageSpec!=null);imageSpec.AssertSource(Commit);return imageSpec;}
  internal void ClaimCopies(string run,string sha,DateTime start,DateTime end){AssertOriginal(run,sha,start,end);Require(hostClaimed&&!copiesClaimed);copiesClaimed=true;}
 }
 // 실행 흐름과 회수 소유를 같은 객체에 둔다. 외부 callback/lease/handle/PID는 받지 않는다.
 internal sealed class QaOwnedRunHost {
  readonly string selected,runId,commit;readonly DateTime issued,until;readonly int ownerThread=Environment.CurrentManagedThreadId;
  readonly QaStandalonePinRun pinRun;
  QaFixtureOwner owner;QaProcessProbe process;bool started,cleaning;string phase="NOT_STARTED",preparation="NOT_STARTED";
  string membership="NOT_OBSERVED",processExit="NOT_OBSERVED",processClose="NOT_OBSERVED",pinTransfer="NOT_OBSERVED",lifetimeEvidence="CHILD_PIN_LIFETIME_NOT_VERIFIED";
  string[] mutation,cleanup,failure,processStop=new[]{"STOP_NOT_REQUESTED","FALLBACK_NOT_REQUESTED","NOT_OBSERVED","NOT_OBSERVED"},imageEvidence=new[]{"FIXED_QA_IMAGES_NOT_CONNECTED","NOT_OBSERVED","NOT_OBSERVED","EXTERNAL_ARTIFACT_TRUST_NOT_CONNECTED"},guardianEvidence=new[]{"G_NOT_CREATED","G_BODY_NOT_CONNECTED","NOT_OS_VALIDATED"};
  QaOwnedRunHost(string id,string run,string sha,DateTime start,DateTime end,QaStandalonePinRun originalPinRun=null){selected=id;runId=run;commit=sha;issued=start;until=end;pinRun=originalPinRun;}
  static bool FailureCase(string id){return Array.IndexOf(new[]{"WINDOW_EXPIRED","CLOCK_REVERSED","PARTIAL_PIN_FAILURE","CLEANUP_UNKNOWN"},id)>=0;}
  public static QaOwnedRunHost Create(string selected,string runId,string commit,DateTime issued,DateTime until){
   Require(QaAdapterConnected);
   QaFixedImageSpec.RequireGeneralHost(commit);
   Require(selected!="CHILD_PIN_LIFETIME"); // 공개 factory에는 원 standalone 실행을 주입하거나 채택하는 입력이 없다.
   Require(selected=="JOB_MEMBERSHIP"||FailureCase(selected)||Array.IndexOf(new[]{"PARENT_REPLACEMENT","REPARSE_CHILD","OUTSIDE_WRITE","FILE_ID_CHANGED","HARD_LINK","DACL_CHANGED"},selected)>=0);
   return new QaOwnedRunHost(selected,runId,commit,issued,until);
  }
  internal static QaOwnedRunHost CreateForStandalonePinRun(QaStandalonePinRun original){
   Require(QaAdapterConnected&&original!=null);original.ClaimHost();
   var host=new QaOwnedRunHost("CHILD_PIN_LIFETIME",original.RunId,original.Commit,original.Issued,original.Until,original);original.RetainOriginalHost(host);return host;
  }
  void OwnerThread(){Require(Environment.CurrentManagedThreadId==ownerThread);}
  public string[][] Execute(){
   OwnerThread();Require(!started&&!cleaning);started=true;
   try{
    if(selected=="CHILD_PIN_LIFETIME"){
     Require(pinRun!=null);pinRun.AssertOriginal(runId,commit,issued,until);
     // 원 peer/observer handshake를 fixture 획득 전에 완료해야 한다.
     phase="QA_C_REPORT_HANDSHAKE_UNCONFIRMED";pinRun.RequireOriginalReportChannel();
     phase="ACQUIRING_ORIGINAL_OWNER";owner=QaFixtureOwner.Begin(selected,runId,commit,issued,until,pinRun);
     phase="PREPARING_ORIGINAL_FIXTURE";preparation=owner.Prepare();
     QaFixtureLease.QaChildPin pins=owner.PrepareChildPin();
     phase="ACQUIRING_ORIGINAL_QA_JOB";process=QaProcessProbe.Begin(runId,commit,issued,until,pinRun);
     phase="STARTING_FIXED_QA_CHILD_WITH_PINS";process.StartFixedSleepProbe(pins,pinRun);
     membership=process.ObserveOriginalJobMembership();
     if(membership=="QA_ORIGINAL_JOB_MEMBERSHIP_OBSERVED_NOT_OS_VALIDATED"){
      phase="OBSERVING_ORIGINAL_CHILD_PIN_CONTROLS";lifetimeEvidence=process.ObserveOriginalPinLifetime(pins);phase=lifetimeEvidence;
     }else phase="QA_CHILD_PIN_MEMBERSHIP_UNCONFIRMED";
    }else if(selected=="JOB_MEMBERSHIP"){
     phase="ACQUIRING_ORIGINAL_QA_JOB";process=QaProcessProbe.Begin(runId,commit,issued,until);
     phase="STARTING_FIXED_QA_SLEEP";process.StartFixedSleepProbe();
     phase="OBSERVING_ORIGINAL_JOB";membership=process.ObserveOriginalJobMembership();
     phase=membership=="QA_ORIGINAL_JOB_MEMBERSHIP_OBSERVED_NOT_OS_VALIDATED"?"QA_MEMBERSHIP_RECORDED_NOT_OS_VALIDATED":"QA_MEMBERSHIP_UNCONFIRMED";
    }else{
     phase="ACQUIRING_ORIGINAL_OWNER";owner=QaFixtureOwner.Begin(selected,runId,commit,issued,until,pinRun);
     if(FailureCase(selected)){
      phase="OBSERVING_ORIGINAL_FAILURE";failure=owner.ObserveFailure();
      Require(failure!=null&&failure.Length==4&&failure[0]==selected);
      phase="QA_FAILURE_RECEIPT_RECORDED_NOT_OS_VALIDATED";
     }else{
      phase="PREPARING_ORIGINAL_FIXTURE";preparation=owner.Prepare();
      phase="MUTATING_ORIGINAL_FIXTURE";mutation=owner.Mutate();
      Require(mutation!=null&&mutation.Length==4&&mutation[0]==selected);
      phase=mutation[2]=="MUTATION_ATTEMPT_RECORDED_NOT_GUARD_RESULT"?"QA_ACTION_RECORDED_NOT_OS_VALIDATED":"QA_ACTION_UNCONFIRMED";
     }
    }
   }catch{if(phase!="QA_C_REPORT_TRANSPORT_UNCONNECTED")phase="QA_HOST_FLOW_UNCONFIRMED";}
   finally{CleanupOriginalOwner();}
   return Snapshot();
  }
  void CleanupOriginalOwner(){
   // 원 C의 예산 실패는 native 정리를 막지만 UNKNOWN Snapshot9의 메모리 보존은 막지 않는다.
   if(pinRun!=null)try{pinRun.RequireCurrentBudget();}catch{
    OwnerThread();cleaning=true;phase="QA_HOST_BUDGET_OR_CLOSE_UNKNOWN_PRESERVED";
    processExit="QA_EXIT_UNCONFIRMED";processClose="QA_CLOSE_UNCONFIRMED";
    cleanup=new[]{"NOT_ATTEMPTED","ORIGINAL_BUDGET_OR_CLOSE_UNKNOWN_PRESERVED","NOT_APPLICABLE"};return;
   }
   OwnerThread();cleaning=true;
   if(process!=null){
    pinTransfer=process.ChildPinTransferStatus??"NOT_OBSERVED";
    if(processClose!="QA_OWN_HANDLES_CLOSED_NOT_OS_VALIDATED"&&processClose!="QA_CLOSE_UNCONFIRMED"){
     try{processExit=process.StopOwnedQaAndObserve();}catch{processExit="QA_EXIT_UNCONFIRMED";}
     // 종료 관측이 불명하면 이 메서드도 원 process/Job을 다시 확인하고 살아있는 handle을 보존한다.
     try{processClose=process.CloseAfterObservedExit();}catch{processClose="QA_CLOSE_UNCONFIRMED";}
    }
    processStop=process.StopSnapshot();
    imageEvidence=process.ImageSnapshot();
    guardianEvidence=process.GuardianSnapshot();
    if(owner==null)return;
    if(processClose!="QA_OWN_HANDLES_CLOSED_NOT_OS_VALIDATED"){
     cleanup=new[]{"NOT_ATTEMPTED","DEPENDENT_QA_PROCESS_UNCONFIRMED_PRESERVED","NOT_APPLICABLE"};return;
    }
   }
   if(owner==null){cleanup=new[]{"NOT_ATTEMPTED","ORIGINAL_OWNER_UNAVAILABLE_PRESERVED","NOT_APPLICABLE"};return;}
   try{cleanup=owner.Cleanup();}
   catch{cleanup=new[]{"CASE_UNCONFIRMED","CLEANUP_RECEIPT_UNCONFIRMED_PRESERVED","NOT_APPLICABLE"};}
  }
  public string[][] Cleanup(){OwnerThread();CleanupOriginalOwner();return Snapshot();}
  static string[] Copy(string[] value){return value==null?new string[0]:(string[])value.Clone();}
  public string[][] Snapshot(){
   OwnerThread();return new[]{new[]{selected,runId,commit,phase,preparation,"NOT_OS_VALIDATED","NOT_ACCEPTANCE"},Copy(mutation),Copy(cleanup),Copy(failure),new[]{membership,processExit,processClose},new[]{pinTransfer,lifetimeEvidence},Copy(processStop),Copy(imageEvidence),Copy(guardianEvidence)};
  }
 }
 [StructLayout(LayoutKind.Sequential)]struct IoCounters {internal ulong ReadOps,WriteOps,OtherOps,ReadBytes,WriteBytes,OtherBytes;}
 [StructLayout(LayoutKind.Sequential)]struct BasicLimits {internal long ProcessTime,JobTime;internal uint Flags;internal UIntPtr MinimumWorkingSet,MaximumWorkingSet;internal uint ActiveProcesses;internal UIntPtr Affinity;internal uint Priority,Scheduling;}
 [StructLayout(LayoutKind.Sequential)]struct ExtendedLimits {internal BasicLimits Basic;internal IoCounters Io;internal UIntPtr ProcessMemory,JobMemory,PeakProcessMemory,PeakJobMemory;}
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]struct StartupInfo {internal uint Size;internal string Reserved,Desktop,Title;internal uint X,Y,Width,Height,CharsX,CharsY,Fill,Flags;internal ushort Show,ReservedSize;internal IntPtr ReservedPtr,Input,Output,Error;}
 [StructLayout(LayoutKind.Sequential)]struct StartupEx {internal StartupInfo Startup;internal IntPtr Attributes;}
 [StructLayout(LayoutKind.Sequential)]struct NativeProcessInformation {internal IntPtr Process,Thread;internal uint Pid,Tid;}
 sealed class ProcessInformation {internal KernelHandle Process,Thread;internal uint Pid;internal long Created;internal bool ObserverOnly;internal ProcessInformation Guardian;}
 [StructLayout(LayoutKind.Sequential)]struct FileTime {internal uint Low,High;internal long Ticks{get{return((long)High<<32)|Low;}}}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern KernelHandle CreateJobObjectW(IntPtr attributes,string name);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetInformationJobObject(KernelHandle job,int kind,ref ExtendedLimits value,uint size);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool QueryInformationJobObject(KernelHandle job,int kind,IntPtr value,uint size,out uint returned);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool IsProcessInJob(KernelHandle process,KernelHandle job,out bool member);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool InitializeProcThreadAttributeList(IntPtr list,uint count,uint flags,ref UIntPtr size);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,UIntPtr attribute,IntPtr value,UIntPtr size,IntPtr old,IntPtr returned);
 [DllImport("kernel32.dll")]static extern void DeleteProcThreadAttributeList(IntPtr list);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool CreateProcessW(string application,StringBuilder command,IntPtr processSecurity,IntPtr threadSecurity,bool inherit,uint flags,IntPtr environment,string cwd,ref StartupEx startup,out NativeProcessInformation process);
 [DllImport("kernel32.dll",SetLastError=true)]static extern uint ResumeThread(KernelHandle thread);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetProcessTimes(KernelHandle process,out FileTime created,out FileTime ended,out FileTime kernel,out FileTime user);
 [DllImport("kernel32.dll",SetLastError=true)]static extern uint GetProcessId(KernelHandle process);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool QueryFullProcessImageNameW(KernelHandle process,uint flags,StringBuilder path,ref uint size);
 [DllImport("advapi32.dll",SetLastError=true)]static extern bool OpenProcessToken(KernelHandle process,uint access,out KernelHandle token);
 [DllImport("advapi32.dll",SetLastError=true)]static extern bool GetTokenInformation(KernelHandle token,int kind,IntPtr data,uint size,out uint needed);
 [DllImport("kernel32.dll")]static extern uint WaitForSingleObject(KernelHandle process,uint milliseconds);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool TerminateJobObject(KernelHandle job,uint exitCode);

 // 원 handle만 보관한다. 임의 PID 채택·기존 process 재탐색·외부 Job 입력 API는 없다.
  [DllImport("iphlpapi.dll")]static extern uint GetExtendedTcpTable(IntPtr table,ref uint size,[MarshalAs(UnmanagedType.Bool)]bool order,uint addressFamily,uint tableClass,uint reserved);
  // Parent end only. The fixed local name is a rendezvous, never an admission claim.
  sealed class P3OwnedNodeChannel {
   readonly PathLease paths;
   readonly int ownerThread=Environment.CurrentManagedThreadId;
   const int FrameBytes=256;
   KernelHandle pipe,signal;
   IntPtr data,overlapped;
   bool pending,failed,closeAttempted,closed;
   internal P3OwnedNodeChannel(PathLease owned){paths=owned;}
   internal KernelHandle Pipe{get{return pipe;}}
   void Current(){Require(Environment.CurrentManagedThreadId==ownerThread&&!closeAttempted&&!failed);paths.AssertCurrentWindow();}
   internal void Open(){
    Current();Require(pipe==null);
    byte[] descriptor=NewDirectoryDescriptor(paths.Owner);
    IntPtr security=Marshal.AllocHGlobal(descriptor.Length);
    try{
     Marshal.Copy(descriptor,0,security,descriptor.Length);
     var attributes=new QaSecurityAttributes{Size=(uint)Marshal.SizeOf(typeof(QaSecurityAttributes)),Descriptor=security,Inherit=0};
     Current();
     pipe=CreateNamedPipeW(@"\\.\pipe\anvil-v3-p3-owned-node",0x3u|0x40000000u|0x80000u,0x4u|0x2u|0x8u,1,256,256,0,ref attributes);
     uint flags;Require(pipe!=null&&!pipe.IsInvalid&&GetFileType(pipe)==3&&GetHandleInformation(pipe,out flags)&&flags==0);
     Current();
    }catch{failed=true;throw;}finally{Marshal.FreeHGlobal(security);}
   }
   void ReleaseCompletedIo(){
    Require(!pending);
    if(signal!=null){
     signal.Dispose();Require(signal.IsInvalid||signal.CloseAttempted&&signal.CloseSucceeded);signal=null;
    }
    if(data!=IntPtr.Zero){Marshal.FreeHGlobal(data);data=IntPtr.Zero;}
    if(overlapped!=IntPtr.Zero){Marshal.FreeHGlobal(overlapped);overlapped=IntPtr.Zero;}
   }
   static bool TerminalError(int error){return error==995||error==109||error==232||error==234;}
   byte[] Transfer(int operation,byte[] outgoing,DateTime deadline){
    Current();Require(pipe!=null&&!pending&&overlapped==IntPtr.Zero&&signal==null&&data==IntPtr.Zero);
    var clock=Stopwatch.StartNew();
    try{
     Require(paths.ChannelRemainingMilliseconds(deadline)>0);
     signal=CreateEventW(IntPtr.Zero,true,false,null);uint flags;
     Require(signal!=null&&!signal.IsInvalid&&GetHandleInformation(signal,out flags)&&flags==0);
     overlapped=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(QaOverlapped)));
     Marshal.StructureToPtr(new QaOverlapped{Event=signal.DangerousGetHandle()},overlapped,false);
     if(operation!=0){data=Marshal.AllocHGlobal(FrameBytes);if(outgoing!=null)Marshal.Copy(outgoing,0,data,outgoing.Length);}
     Current();Require(paths.ChannelRemainingMilliseconds(deadline)>0);
     uint count=0;pending=true;
     bool ok=operation==0?ConnectNamedPipe(pipe,overlapped):operation==1?ReadQaPipe(pipe,data,FrameBytes,out count,overlapped):WriteQaPipe(pipe,data,(uint)outgoing.Length,out count,overlapped);
     int error=ok?0:Marshal.GetLastWin32Error();
     if(!ok&&operation==0&&error==535)ok=true; // A peer connected before ConnectNamedPipe.
     if(ok||error!=997)pending=false;
     while(pending){
      Current();
      long remaining=Math.Min(5000-clock.ElapsedMilliseconds,paths.ChannelRemainingMilliseconds(deadline));
      Require(remaining>0);
      uint wait=WaitForSingleObject(signal,(uint)Math.Min(25,remaining));Require(wait==0||wait==258);
      ok=GetOverlappedResult(pipe,overlapped,out count,false);error=ok?0:Marshal.GetLastWin32Error();
      if(ok||TerminalError(error))pending=false;else Require(error==996);
     }
     Current();Require(ok&&clock.ElapsedMilliseconds<5000&&paths.ChannelRemainingMilliseconds(deadline)>0);
     byte[] result=new byte[0];
     if(operation==1){Require(count>0&&count<=FrameBytes);result=new byte[(int)count];Marshal.Copy(data,result,0,result.Length);}
     if(operation==2)Require(count==outgoing.Length);
     ReleaseCompletedIo();
     return result;
    }catch{failed=true;throw;} // Pending buffers stay owned until cancellation is observed terminal.
   }
   internal void Connect(){Transfer(0,null,paths.ChannelUntil.AddSeconds(-30));}
   internal void Send(string frame){
    byte[] bytes=Encoding.ASCII.GetBytes(frame);Require(bytes.Length>0&&bytes.Length<=FrameBytes);
    Transfer(2,bytes,paths.ChannelUntil.AddSeconds(-30));
   }
   internal void Expect(string frame){
    DateTime deadline=paths.ChannelUntil.AddSeconds(frame=="ANVIL_P3_CLOSE_RETURNED_V1"?-15:-30);
    Require(Encoding.ASCII.GetString(Transfer(1,null,deadline))==frame);
   }
   internal bool CloseAfterExit(){
    Require(Environment.CurrentManagedThreadId==ownerThread);
    if(closeAttempted)return closed;
    closeAttempted=true;
    try{
     if(pending){
      var clock=Stopwatch.StartNew();
      CancelIoEx(pipe,overlapped);
      while(pending){
       long remaining=5000-clock.ElapsedMilliseconds;Require(remaining>0);
       uint count;bool done=GetOverlappedResult(pipe,overlapped,out count,false);int error=done?0:Marshal.GetLastWin32Error();
       if(done||TerminalError(error)){pending=false;break;}
       Require(error==996);uint wait=WaitForSingleObject(signal,(uint)Math.Min(25,remaining));Require(wait==0||wait==258);
      }
     }
     ReleaseCompletedIo();
     if(pipe!=null){pipe.Dispose();Require(pipe.IsInvalid||pipe.CloseAttempted&&pipe.CloseSucceeded);}
     closed=true;return true;
    }catch{return false;}
   }
  }
  internal sealed class OwnedRuntime:IDisposable {
  readonly PathLease paths;readonly KernelHandle job;readonly List<ProcessInformation> children=new List<ProcessInformation>();
  readonly HashSet<string> roles=new HashSet<string>(StringComparer.Ordinal);
  readonly int ownerThread=Environment.CurrentManagedThreadId;
  readonly List<KernelHandle> imagePins=new List<KernelHandle>();bool disposed,terminationRequested,faulted;int started;
  NativeProcessInformation unconfirmedStart;
  bool startUnconfirmed;
  ProcessInformation originalNode;
  P3OwnedNodeChannel nodeChannel;
  bool nodeChannelAttempted,nodeStartSent,nodeStopAttempted;
  // Child-local slot is transfer metadata for a future protected native registration.
  IntPtr parentObserverSlot,parentObserverUnconfirmedReadback;
  KernelHandle parentObserverReadback;
  bool parentObserverStaged,parentObserverCloseUnconfirmed;
  internal bool NodeProbeAllowed{get{return nodeStartSent&&!nodeStopAttempted;}}
  internal bool PathPinsMayBeReleased{get;private set;}
  internal OwnedRuntime(PathLease lease){
   Require(ProductionAdapterConnected);Require(lease!=null);paths=lease;paths.AttachRuntime(this);
   try{
    job=CreateJobObjectW(IntPtr.Zero,null);Require(job!=null&&!job.IsInvalid);
    uint flags;Require(GetHandleInformation(job,out flags)&&flags==0);var limits=new ExtendedLimits{Basic=new BasicLimits{Flags=0x2000|0x8,ActiveProcesses=2}};uint size=(uint)Marshal.SizeOf(typeof(ExtendedLimits));Require(SetInformationJobObject(job,9,ref limits,size));IntPtr buffer=Marshal.AllocHGlobal((int)size);try{uint returned;Require(QueryInformationJobObject(job,9,buffer,size,out returned)&&returned==size);var actual=(ExtendedLimits)Marshal.PtrToStructure(buffer,typeof(ExtendedLimits));Require(actual.Basic.Flags==(0x2000|0x8)&&actual.Basic.ActiveProcesses==2);}finally{Marshal.FreeHGlobal(buffer);}Require(ActiveCount()==0);
   }catch{
    // No child can have started here. A missing native return is still unconfirmed.
    if(job!=null&&!job.IsInvalid){
     job.Dispose();
     if(!job.CloseSucceeded)throw new InvalidOperationException("DEVELOPMENT_RECOVERY_HANDLE_CLOSE_UNCONFIRMED");
    }
    PathPinsMayBeReleased=job!=null;
    throw;
   }
  }
  int ActiveCount(){
   IntPtr data=Marshal.AllocHGlobal(8+IntPtr.Size*2);
   try{uint returned;Require(QueryInformationJobObject(job,3,data,(uint)(8+IntPtr.Size*2),out returned)&&returned>=8&&returned<=8+IntPtr.Size*2);int total=Marshal.ReadInt32(data),listed=Marshal.ReadInt32(data,4);Require(total>=0&&total<=2&&listed==total);for(int i=0;i<listed;i++){long value=Marshal.ReadIntPtr(data,8+IntPtr.Size*i).ToInt64();Require(value>0&&value<=UInt32.MaxValue&&children.Exists(child=>child.Pid==(uint)value));}return total;}
   finally{Marshal.FreeHGlobal(data);}
  }
  void Check(){Require(!disposed&&!terminationRequested&&!faulted);paths.Check();int active=ActiveCount();paths.Check();Require(active<=children.Count);}
  internal static void CheckOwner(KernelHandle process,SecurityIdentifier owner){
   KernelHandle token;Require(OpenProcessToken(process,8,out token));
   using(token){uint length;GetTokenInformation(token,1,IntPtr.Zero,0,out length);Require(length>0&&length<=65536);IntPtr data=Marshal.AllocHGlobal((int)length);try{Require(GetTokenInformation(token,1,data,length,out length));Require(owner.Equals(new SecurityIdentifier(Marshal.ReadIntPtr(data))));}finally{Marshal.FreeHGlobal(data);}}
  }
  void PinImage(string path,string hash,long? expectedSize){
   // 두 고정 설치 image도 parent 경로부터 원 handle로 pin한다. 새 프로그램/임의경로0.
   paths.AssertCurrentWindow();KernelHandle drive=CreateFileW(@"\\?\C:\",ReadControl|ReadAttributes|Synchronize|0x20,ShareRead|ShareWrite,IntPtr.Zero,3,BackupSemantics|OpenReparse,IntPtr.Zero);
   imagePins.Add(drive);Read(drive,@"C:\",true);RequireNtfs(drive);KernelHandle at=drive;string expected=@"C:\";
   string[] segments=path.Substring(3).Split('\\');
   for(int i=0;i<segments.Length;i++){paths.AssertCurrentWindow();expected=Path.Combine(expected,segments[i]);at=Relative(at,segments[i],i<segments.Length-1,false,paths.Owner);imagePins.Add(at);Read(at,expected,i<segments.Length-1);paths.AssertCurrentWindow();}
   Fact before=Read(at,path,false);
   Require(!expectedSize.HasValue||before.Size==expectedSize.Value);
   SafeFileHandle copy;Require(DuplicateHandle(GetCurrentProcess(),at,GetCurrentProcess(),out copy,0,false,2));
   using(copy)using(var file=new FileStream(copy,FileAccess.Read))using(var sha=SHA256.Create())Require(BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant()==hash);
   Require(Same(before,Read(at,path,false)));
  }
  internal void StartFixed(string role){
   Require(Environment.CurrentManagedThreadId==ownerThread);
   try{StartFixedCore(role);}catch{faulted=true;throw;}
  }
  void StartFixedCore(string role){
   Check();paths.RequirePinnedManifest();Require(started<2&&(role=="NODE"||role=="TUNNEL")&&!roles.Contains(role));
   string image=role=="NODE"?@"C:\Program Files\nodejs\node.exe":@"C:\Windows\System32\OpenSSH\ssh.exe";
   // Exact Node v24.22.1 image for this P3 runtime only. The SSH pin remains separate.
   string imageHash=role=="NODE"?"d702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5":"98d447730047f5df91373e852d057928a921c3d1e89938700ab656ba84b19dc8";
   PinImage(image,imageHash,role=="NODE"?(long?)93915464:null);Check();
   string arguments=role=="NODE"?"\""+DataRoot+@"\n4-recovery-01\artifacts\scripts\development-recovery-entry.ts"+"\"":"-N -L 127.0.0.1:5546:127.0.0.1:5546 -o ExitOnForwardFailure=yes -o BatchMode=yes -o ControlMaster=no -o ControlPath=none WSL-server";
   if(role=="NODE"){
    nodeChannel=new P3OwnedNodeChannel(paths);
    nodeChannel.Open();
   }
   byte[] environmentBytes=paths.BuildChildEnvironment(role);
   SafeFileHandle[] copies=paths.DuplicateSelectedPins();var imageCopies=new List<SafeFileHandle>();
   IntPtr list=IntPtr.Zero,jobValue=IntPtr.Zero,handleValue=IntPtr.Zero,environment=IntPtr.Zero;bool initialized=false;
   ProcessInformation created=null;bool retained=false;
   try{
    foreach(var pin in imagePins){SafeFileHandle copy;Require(DuplicateHandle(GetCurrentProcess(),pin,GetCurrentProcess(),out copy,0,true,2));imageCopies.Add(copy);}
    Require(copies.Length+imageCopies.Count<=MaxRetainedHandles);
    UIntPtr size=UIntPtr.Zero;bool first=InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size);int error=Marshal.GetLastWin32Error();Require(!first&&error==122&&size.ToUInt64()>0&&size.ToUInt64()<=1048576);
    list=Marshal.AllocHGlobal(checked((int)size.ToUInt64()));Require(InitializeProcThreadAttributeList(list,2,0,ref size));initialized=true;
    jobValue=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(jobValue,job.DangerousGetHandle());
    Require(UpdateProcThreadAttribute(list,0,new UIntPtr(0x2000d),jobValue,new UIntPtr((uint)IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
    int count=copies.Length+imageCopies.Count;handleValue=Marshal.AllocHGlobal(checked(count*IntPtr.Size));int index=0;
    foreach(var copy in copies)Marshal.WriteIntPtr(handleValue,IntPtr.Size*index++,copy.DangerousGetHandle());foreach(var copy in imageCopies)Marshal.WriteIntPtr(handleValue,IntPtr.Size*index++,copy.DangerousGetHandle());
    Require(UpdateProcThreadAttribute(list,0,new UIntPtr(0x20002),handleValue,new UIntPtr(checked((uint)(count*IntPtr.Size))),IntPtr.Zero,IntPtr.Zero));
    environment=Marshal.AllocHGlobal(environmentBytes.Length);
    Marshal.Copy(environmentBytes,0,environment,environmentBytes.Length);
    Check();var startup=new StartupEx{Startup=new StartupInfo{Size=(uint)Marshal.SizeOf(typeof(StartupEx))},Attributes=list};
    // CREATE_SUSPENDED + EXTENDED_STARTUPINFO_PRESENT + CREATE_NO_WINDOW + CREATE_UNICODE_ENVIRONMENT.
    startUnconfirmed=true;
    bool spawned=CreateProcessW(image,new StringBuilder("\""+image+"\" "+arguments),IntPtr.Zero,IntPtr.Zero,true,0x4u|0x80000u|0x8000000u|0x400u,environment,DataRoot+@"\n4-recovery-01\artifacts",ref startup,out unconfirmedStart);
    if(!spawned){
     // Nonzero failure outputs are retained as facts, never adopted as owned handles.
     startUnconfirmed=unconfirmedStart.Process!=IntPtr.Zero||unconfirmedStart.Thread!=IntPtr.Zero||unconfirmedStart.Pid!=0||unconfirmedStart.Tid!=0;
     throw Denied();
    }
    created=new ProcessInformation{Process=new KernelHandle(unconfirmedStart.Process),Thread=new KernelHandle(unconfirmedStart.Thread),Pid=unconfirmedStart.Pid};
    children.Add(created);retained=true;started++;roles.Add(role); // 이후 검사 실패도 원 handle 소유권을 잃지 않는다.
    Require(!created.Process.IsInvalid&&!created.Thread.IsInvalid&&created.Pid>0);
    unconfirmedStart=new NativeProcessInformation();
    startUnconfirmed=false;
    bool member;Require(IsProcessInJob(created.Process,job,out member)&&member&&GetProcessId(created.Process)==created.Pid);
    var actual=new StringBuilder(8192);uint capacity=8192;Require(QueryFullProcessImageNameW(created.Process,0,actual,ref capacity)&&String.Equals(actual.ToString(),image,StringComparison.OrdinalIgnoreCase));
    CheckOwner(created.Process,paths.Owner);FileTime begun,ended,kernel,user;Require(GetProcessTimes(created.Process,out begun,out ended,out kernel,out user)&&begun.Ticks>0);
    created.Created=begun.Ticks;
    if(role=="NODE")StageOriginalParentObserver(created);
    Check();Require(ResumeThread(created.Thread)==1);
    if(role=="NODE")originalNode=created;
   }finally{
    if(environment!=IntPtr.Zero)Marshal.FreeHGlobal(environment);
    // 부분 실패의 자식은 suspended라도 Job 소유로 보존한다. 아직 정상 복귀가 입증됐다고 하지 않는다.
    if(!retained&&created!=null){if(created.Thread!=null)created.Thread.Dispose();if(created.Process!=null)created.Process.Dispose();}
    if(initialized)DeleteProcThreadAttributeList(list);if(list!=IntPtr.Zero)Marshal.FreeHGlobal(list);if(jobValue!=IntPtr.Zero)Marshal.FreeHGlobal(jobValue);if(handleValue!=IntPtr.Zero)Marshal.FreeHGlobal(handleValue);
    foreach(var copy in copies)copy.Dispose();foreach(var copy in imageCopies)copy.Dispose();
   }
  }
  [DllImport("kernel32.dll",EntryPoint="DuplicateHandle",SetLastError=true)]
  static extern bool DuplicateP3ParentIntoChild(IntPtr sourceProcess,IntPtr source,KernelHandle child,out IntPtr target,uint access,bool inherit,uint options);
  void StageOriginalParentObserver(ProcessInformation node){
   Check();Require(parentObserverSlot==IntPtr.Zero&&!parentObserverStaged&&children.Contains(node));
   IntPtr self=GetCurrentProcess();
   uint pid=GetCurrentProcessId();
   FileTime begun,ended,kernel,user;
   // The pseudo-handle is used only as the source of an explicit, minimum-rights duplicate.
   long parentCreated;
   using(var view=new KernelHandle(self,false)){
    Require(pid>0);
    Require(GetProcessTimes(view,out begun,out ended,out kernel,out user)&&begun.Ticks>0);
    parentCreated=begun.Ticks;
   }
   IntPtr childSlot;
   bool copied=DuplicateP3ParentIntoChild(self,self,node.Process,out childSlot,0x101000u,false,0);
   parentObserverSlot=childSlot;
   Require(copied&&childSlot.ToInt64()>0);

   paths.AssertCurrentWindow();
   parentObserverCloseUnconfirmed=true;
   IntPtr rawCopy;
   if(!DuplicateQaFromChild(node.Process,parentObserverSlot,self,out rawCopy,0,false,2)||rawCopy.ToInt64()<=0){
    parentObserverUnconfirmedReadback=rawCopy;
    parentObserverCloseUnconfirmed=parentObserverUnconfirmedReadback!=IntPtr.Zero;
    throw Denied();
   }
   parentObserverReadback=new KernelHandle(rawCopy);
   uint flags;FileTime observed;
   Require(GetHandleInformation(parentObserverReadback,out flags)&&flags==0&&GetProcessId(parentObserverReadback)==pid);
   QaExactProcessAccess(parentObserverReadback,0x101000u);
   Require(GetProcessTimes(parentObserverReadback,out observed,out ended,out kernel,out user)&&observed.Ticks==parentCreated&&
    WaitForSingleObject(parentObserverReadback,0)==258);
   CheckOwner(parentObserverReadback,paths.Owner);
   paths.AssertCurrentWindow();
   parentObserverReadback.Dispose();
   Require(parentObserverReadback.CloseAttempted&&parentObserverReadback.CloseSucceeded);
   parentObserverCloseUnconfirmed=false;
   Check();
   parentObserverStaged=true;
  }
  internal void AssertOriginalNodeForProbe(){
   Check();
   var node=originalNode;
   Require(node!=null&&GetProcessId(node.Process)==node.Pid);
   bool member;Require(IsProcessInJob(node.Process,job,out member)&&member);
   FileTime begun,ended,kernel,user;
   Require(GetProcessTimes(node.Process,out begun,out ended,out kernel,out user)&&begun.Ticks==node.Created);
   Require(WaitForSingleObject(node.Process,0)==258);
   paths.Check();
  }
  void AssertOriginalNodeChannelPeer(){
   AssertOriginalNodeForProbe();
   uint pid;Require(GetNamedPipeClientProcessId(nodeChannel.Pipe,out pid)&&pid==originalNode.Pid);
   AssertOriginalNodeForProbe();
  }
  internal void ConnectOriginalNodeChannel(){
   AssertOriginalNodeForProbe();Require(nodeChannel!=null&&parentObserverStaged&&!nodeChannelAttempted);nodeChannelAttempted=true;
   var invariant=System.Globalization.CultureInfo.InvariantCulture;
   nodeChannel.Connect();
   AssertOriginalNodeChannelPeer();
   nodeChannel.Expect("ANVIL_P3_HELLO_V1");
   AssertOriginalNodeChannelPeer();
   nodeChannel.Send("ANVIL_P3_START_V1|"+paths.ChannelIssued.ToString("o",invariant)+"|"+paths.ChannelUntil.ToString("o",invariant));
   AssertOriginalNodeChannelPeer();
   nodeStartSent=true;
  }
  internal void RequestOriginalNodeStop(){
   Require(nodeStartSent&&!nodeStopAttempted);
   nodeStopAttempted=true;
   AssertOriginalNodeChannelPeer();
   nodeChannel.Send("ANVIL_P3_STOP_V1");
   AssertOriginalNodeChannelPeer();
   nodeChannel.Expect("ANVIL_P3_CLOSE_RETURNED_V1");
   AssertOriginalNodeChannelPeer();
  }
  static int ReadTcpPort(IntPtr row,int offset){
   // The DWORD holds the network-order port in its low two bytes; the remaining bytes are unused.
   int value=Marshal.ReadInt32(row,offset);
   return ((value&0xff)<<8)|((value>>8)&0xff);
  }
  internal void AssertOriginalNodeProbePeer(string clientAddress,int clientPort,string serverAddress,int serverPort){
   Require(clientAddress=="127.0.0.1"&&serverAddress=="127.0.0.1"&&clientPort>0&&clientPort<=65535&&serverPort==3830&&clientPort!=serverPort);
   AssertOriginalNodeForProbe();
   var node=originalNode;
   // AF_INET / TCP_TABLE_OWNER_PID_ALL. One size query and one read, with no retry on churn.
   uint size=0;Require(GetExtendedTcpTable(IntPtr.Zero,ref size,false,2,5,0)==122&&size>=4&&size<=4194304);
   uint allocated=size;
   IntPtr table=Marshal.AllocHGlobal((int)allocated);
   try{
    Require(GetExtendedTcpTable(table,ref size,false,2,5,0)==0&&size>=4&&size<=allocated);
    // MIB_TCPTABLE_OWNER_PID: DWORD count, then rows of six DWORDs.
    int count=Marshal.ReadInt32(table);Require(count>=0&&count<=(size-4)/24);
    const int loopback=0x0100007f;
    int matches=0;
    for(int i=0;i<count;i++){
     IntPtr row=IntPtr.Add(table,4+i*24);
     // Observe the accepted server connection, whose local/remote tuple reverses the TLS client's.
     if(Marshal.ReadInt32(row,4)!=loopback||ReadTcpPort(row,8)!=serverPort||Marshal.ReadInt32(row,12)!=loopback||ReadTcpPort(row,16)!=clientPort)continue;
     matches++;
     Require(matches==1&&Marshal.ReadInt32(row,0)==5&&unchecked((uint)Marshal.ReadInt32(row,20))==node.Pid);
    }
    Require(matches==1);
   }finally{Marshal.FreeHGlobal(table);}
   AssertOriginalNodeForProbe();
  }
  internal bool ObserveExit(){
   Require(!disposed&&Environment.CurrentManagedThreadId==ownerThread);
   if(startUnconfirmed)return false;
   bool exited=true;foreach(var child in children)exited&=WaitForSingleObject(child.Process,0)==0;
   return exited&&ActiveCount()==0;
  }
  internal bool RequestOwnedForceAndObserve(){
   // caller의 bool/metadata를 강제 종료 허가로 받아들이지 않는다. 실제 결정 adapter는 아직 없다.
   throw new InvalidOperationException("DEVELOPMENT_RECOVERY_FORCE_NOT_AUTHORIZED");
  }
  bool TerminateOwnedJobCore(){
   Require(ProductionAdapterConnected&&!disposed&&!terminationRequested);terminationRequested=true;
   Require(TerminateJobObject(job,124));var clock=Stopwatch.StartNew();
   foreach(var child in children){long remaining=15000-clock.ElapsedMilliseconds;if(remaining<=0||WaitForSingleObject(child.Process,(uint)remaining)!=0)return false;}
   return ActiveCount()==0;
  }
  public void Dispose(){
   Require(Environment.CurrentManagedThreadId==ownerThread);
   if(!disposed){
    if(!ObserveExit())throw new InvalidOperationException("DEVELOPMENT_RECOVERY_TERMINATION_UNCONFIRMED");
    if(nodeChannel!=null&&!nodeChannel.CloseAfterExit())throw new InvalidOperationException("DEVELOPMENT_RECOVERY_CHANNEL_CLOSE_UNCONFIRMED");
    if(parentObserverCloseUnconfirmed)throw new InvalidOperationException("DEVELOPMENT_RECOVERY_PARENT_OBSERVER_CLOSE_UNCONFIRMED");
    disposed=true;
    bool unknown=false;
    foreach(var child in children){child.Thread.Dispose();child.Process.Dispose();unknown|=!child.Thread.CloseSucceeded||!child.Process.CloseSucceeded;}
    for(int i=imagePins.Count-1;i>=0;i--){imagePins[i].Dispose();unknown|=!imagePins[i].CloseSucceeded;}
    job.Dispose();unknown|=!job.CloseSucceeded;
    PathPinsMayBeReleased=!unknown;
   }
   if(!PathPinsMayBeReleased)throw new InvalidOperationException("DEVELOPMENT_RECOVERY_HANDLE_CLOSE_UNCONFIRMED");
   paths.Dispose();
  }
 }

 // P3 caller boundary for a future verified, long-lived host on this thread.
 // The host owns admission and shutdown requests; this object accepts neither as authority.
 internal sealed class ProductionHostRun {
  readonly int ownerThread=Environment.CurrentManagedThreadId;
  PathLease paths;
  OwnedRuntime runtime;
  bool acquireAttempted,startFaulted,cleanupRequested,closeAttempted,released;

  internal void Acquire(DateTime issuedAt,DateTime expiresAt,string commit,IList<ManifestEntry> manifest,string manifestHash,IList<ProtectedReference> protectedReferences){
   Require(ProductionAdapterConnected);
   RequireOwnerThread();
   Require(!acquireAttempted);
   acquireAttempted=true;
   paths=new PathLease("P3",issuedAt,expiresAt);
   paths.PinDeclaredManifest(commit,manifest,manifestHash);
   paths.PinProtectedReferences(protectedReferences);
   runtime=new OwnedRuntime(paths);
  }

  internal void StartFixed(string role){
   RequireOwnerThread();
   Require(runtime!=null&&!startFaulted&&!cleanupRequested);
   try{runtime.StartFixed(role);}catch{startFaulted=true;throw;}
  }
  internal void ConnectOwnedNodeChannel(){
   RequireOwnerThread();
   Require(runtime!=null&&!startFaulted&&!cleanupRequested);
   try{runtime.ConnectOriginalNodeChannel();}catch{startFaulted=true;throw;}
  }
  internal void RequestOwnedNodeStop(){
   RequireOwnerThread();
   Require(runtime!=null&&!startFaulted&&!cleanupRequested);
   runtime.RequestOriginalNodeStop();
  }
  // This is source for the owner-thread probe input; liveness alone does not identify the HTTPS peer.
  internal byte[] ReadOwnedNodeProbeCa(){
   RequireOwnerThread();
   Require(runtime!=null&&!startFaulted&&!cleanupRequested&&runtime.NodeProbeAllowed);
   runtime.AssertOriginalNodeForProbe();
   byte[] bytes=paths.ReadPinnedProbeCa();
   runtime.AssertOriginalNodeForProbe();
   return bytes;
  }
  internal void AssertOwnedNodeProbePeer(string clientAddress,int clientPort,string serverAddress,int serverPort){
   RequireOwnerThread();
   Require(runtime!=null&&!startFaulted&&!cleanupRequested&&runtime.NodeProbeAllowed);
   runtime.AssertOriginalNodeProbePeer(clientAddress,clientPort,serverAddress,serverPort);
  }

  internal string TryReleaseAfterExit(){
   RequireOwnerThread();
   Require(acquireAttempted);
   cleanupRequested=true;
   if(released)return "RELEASED";
   // A failed constructor can leave the original objects rooted by PathLease.
   // A missing return is not evidence that there is nothing left to close.
   if(runtime==null)return "ACQUISITION_UNCONFIRMED";
   if(closeAttempted)return "CLOSE_UNCONFIRMED";
   try{if(!runtime.ObserveExit())return "EXIT_UNCONFIRMED";}
   catch{return "EXIT_UNCONFIRMED";}
   closeAttempted=true;
   try{runtime.Dispose();}
   catch{return "CLOSE_UNCONFIRMED";}
   runtime=null;
   paths=null;
   released=true;
   return "RELEASED";
  }

  void RequireOwnerThread(){
   Require(Environment.CurrentManagedThreadId==ownerThread);
  }
 }
 [StructLayout(LayoutKind.Sequential)]struct QaSecurityAttributes {internal uint Size;internal IntPtr Descriptor;internal int Inherit;}
 [StructLayout(LayoutKind.Sequential)]struct QaOverlapped {internal UIntPtr Internal,InternalHigh;internal uint Offset,OffsetHigh;internal IntPtr Event;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern KernelHandle CreateNamedPipeW(string name,uint openMode,uint pipeMode,uint instances,uint outputSize,uint inputSize,uint timeout,ref QaSecurityAttributes security);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern KernelHandle CreateEventW(IntPtr security,bool manualReset,bool initialState,string name);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool ConnectNamedPipe(KernelHandle pipe,IntPtr overlapped);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetNamedPipeClientProcessId(KernelHandle pipe,out uint pid);
 [DllImport("kernel32.dll",EntryPoint="ReadFile",SetLastError=true)]static extern bool ReadQaPipe(KernelHandle pipe,IntPtr data,uint length,out uint read,IntPtr overlapped);
 [DllImport("kernel32.dll",EntryPoint="WriteFile",SetLastError=true)]static extern bool WriteQaPipe(KernelHandle pipe,IntPtr data,uint length,out uint written,IntPtr overlapped);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool CancelIoEx(KernelHandle pipe,IntPtr overlapped);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetOverlappedResult(KernelHandle pipe,IntPtr overlapped,out uint transferred,bool wait);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetExitCodeProcess(KernelHandle process,out uint exitCode);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool TerminateProcess(KernelHandle process,uint exitCode);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetNamedPipeHandleState(KernelHandle pipe,ref uint mode,IntPtr maximum,IntPtr timeout);
 static byte[] QaRunBinding(string run,string commit,DateTime from,DateTime until){
  using(var hash=SHA256.Create())return hash.ComputeHash(Encoding.ASCII.GetBytes("CHILD_PIN_LIFETIME|"+run+"|"+commit+"|"+from.ToString("o",System.Globalization.CultureInfo.InvariantCulture)+"|"+until.ToString("o",System.Globalization.CultureInfo.InvariantCulture)));
 }
 static byte[] QaFixedFrame(byte role,byte op,uint sequence,byte[] binding,byte[] payload){
  Require(IntPtr.Size==8&&BitConverter.IsLittleEndian&&binding!=null&&binding.Length==32&&payload!=null&&payload.Length<=4048&&sequence>=1&&sequence<=8);
  byte[] frame=new byte[48+payload.Length];frame[0]=65;frame[1]=86;frame[2]=51;frame[3]=81;frame[4]=1;frame[5]=role;frame[6]=1;frame[7]=op;
  Buffer.BlockCopy(BitConverter.GetBytes(sequence),0,frame,8,4);Buffer.BlockCopy(BitConverter.GetBytes((uint)payload.Length),0,frame,12,4);
  Buffer.BlockCopy(binding,0,frame,16,32);Buffer.BlockCopy(payload,0,frame,48,payload.Length);return frame;
 }
 static bool QaEqualBytes(byte[] left,byte[] right){if(left==null||right==null||left.Length!=right.Length)return false;int difference=0;for(int i=0;i<left.Length;i++)difference|=left[i]^right[i];return difference==0;}
 static byte[] QaFixedPayload(byte[] frame,byte role,byte op,uint sequence,byte[] binding){
  Require(frame!=null&&frame.Length>=48&&frame.Length<=4096&&BitConverter.ToUInt32(frame,12)==frame.Length-48);
  byte[] payload=new byte[frame.Length-48];Buffer.BlockCopy(frame,48,payload,0,payload.Length);Require(QaEqualBytes(frame,QaFixedFrame(role,op,sequence,binding,payload)));return payload;
 }
 // R1의 원 process/고정 통신 소스다. 앱·터널·Agent 실행 API나 외부 PID/Job 입력은 없다.
 internal sealed class QaProcessProbe {
  const string Image=@"C:\Program Files\PowerShell\7\pwsh.exe";
  const string ImageHash="bfb46af89433268872ddb43d1ca7a3f433452ee91ed356a9786940f90118e285";
  readonly List<KernelHandle> imagePins=new List<KernelHandle>();readonly List<ProcessInformation> children=new List<ProcessInformation>();
  readonly List<Tuple<ProcessInformation,IntPtr,bool,Fact>> remotePinSlots=new List<Tuple<ProcessInformation,IntPtr,bool,Fact>>();readonly List<KernelHandle> transferChecks=new List<KernelHandle>();
  ProcessInformation stagingChild,originalGuardian,originalWorker;QaStandalonePinRun stagingRun;bool transferCloseUnknown,lifetimeAttempted,guardianCaptureConfirmed,guardianQueryCloseUnknown;QaOriginalWorkerChannel workerChannel,guardianChannel;QaFixtureLease.QaChildPin originalPins;
  KernelHandle guardianQuery;readonly List<KernelHandle> guardianCopies=new List<KernelHandle>();internal string GuardianStatus{get;private set;}
  readonly Stopwatch cleanupClock=new Stopwatch();
  readonly Stopwatch clock=Stopwatch.StartNew();readonly int ownerThread=Environment.CurrentManagedThreadId;
  readonly DateTime from,until,acquired;readonly string runId,commit;DateTime lastWall;TimeSpan lastElapsed;SecurityIdentifier owner;KernelHandle job;QaFixedImageSpec imageSpec;
  string observedControllerDigest="NOT_OBSERVED",observedWorkerDigest="NOT_OBSERVED";
  bool faulted,terminationRequested,closed,closeUnknown;internal string AcquisitionStatus{get;private set;}
  internal string ChildPinTransferStatus{get;private set;}
  string stopStatus="STOP_NOT_REQUESTED";bool jobFallbackRequested;readonly string[] originalExitCodes={"NOT_OBSERVED","NOT_OBSERVED"};
  QaStandalonePinRun inheritedRun;long ParentRemaining(long maximum){Require(maximum>0);return inheritedRun==null?maximum:Math.Min(maximum,inheritedRun.RemainingMilliseconds());} void ParentBudget(){if(inheritedRun!=null)inheritedRun.RequireCurrentBudget();} void CloseOwned(KernelHandle handle){if(inheritedRun==null)handle.Dispose();else inheritedRun.CloseOriginal(handle);} QaProcessProbe(string id,string sha,DateTime start,DateTime end){runId=id;commit=sha;from=start;until=end;acquired=DateTime.UtcNow;lastWall=acquired;AcquisitionStatus="NOT_ACQUIRED";}
  // 원 probe의 G/W별 원 채널만 소비한다. 일반 원격 handle 입력/재접속/재전송 API는 없다.
  sealed class QaOriginalWorkerChannel {
   static readonly List<QaOriginalWorkerChannel> preservedUnknown=new List<QaOriginalWorkerChannel>();
   readonly QaProcessProbe original;readonly byte[] binding;readonly string pipeName,pipeId;readonly byte peerRole;
   KernelHandle pipe,ioEvent;IntPtr ioData,ioOverlapped;bool pending,failed,closed,closeUnknown,preserved,started;int bytesUsed,step;
   long deadline;ProcessInformation peer;long peerCreated;
   byte[] guardianCreated;
   internal QaOriginalWorkerChannel(QaProcessProbe source,byte role=3){
    source.Fresh(true);Require(QaExclusiveSpawnHostConnected&&IntPtr.Size==8&&BitConverter.IsLittleEndian&&(role==2||role==3));original=source;peerRole=role;
    pipeId=Guid.NewGuid().ToString("N");pipeName=@"\\.\pipe\anvil-v3-qa-"+pipeId;
    binding=QaRunBinding(source.runId,source.commit,source.from,source.until);
   }
   internal void Open(){
    original.Fresh(true);Require(pipe==null&&!started&&!closed&&!failed);
    var acl=new RawAcl(2,2);acl.InsertAce(0,new CommonAce(AceFlags.None,AceQualifier.AccessAllowed,0x1f01ff,original.owner,false,null));
    acl.InsertAce(1,new CommonAce(AceFlags.None,AceQualifier.AccessAllowed,0x1f01ff,new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null),false,null));
    var descriptor=new RawSecurityDescriptor(ControlFlags.DiscretionaryAclPresent|ControlFlags.DiscretionaryAclProtected,original.owner,original.owner,null,acl);
    byte[] bytes=new byte[descriptor.BinaryLength];descriptor.GetBinaryForm(bytes,0);IntPtr security=Marshal.AllocHGlobal(bytes.Length);
    try{
     Marshal.Copy(bytes,0,security,bytes.Length);var attributes=new QaSecurityAttributes{Size=(uint)Marshal.SizeOf(typeof(QaSecurityAttributes)),Descriptor=security,Inherit=0};
     // DUPLEX / OVERLAPPED / FIRST_PIPE_INSTANCE와 MESSAGE / READMODE_MESSAGE / REJECT_REMOTE_CLIENTS.
     pipe=CreateNamedPipeW(pipeName,0x3u|0x40000000u|0x80000u,0x4u|0x2u|0x8u,1,4096,4096,0,ref attributes);
     Require(pipe!=null&&!pipe.IsInvalid&&GetFileType(pipe)==3);uint flags;Require(GetHandleInformation(pipe,out flags)&&flags==0);original.Fresh(true);
    }catch{failed=true;throw;}finally{Marshal.FreeHGlobal(security);Array.Clear(bytes,0,bytes.Length);}
   }
   internal string OriginalPipeId(){original.Fresh(true);Require((Object.ReferenceEquals(original.workerChannel,this)||Object.ReferenceEquals(original.guardianChannel,this))&&pipe!=null&&!pipe.IsInvalid&&!started&&!closed&&!failed);return pipeId;}
   void Check(){original.Fresh(false);Require(!closed&&!failed&&original.clock.ElapsedMilliseconds<45000&&original.clock.ElapsedMilliseconds<deadline);}
   void CheckPeer(){
    Check();Require(peer!=null&&original.children.Contains(peer)&&GetProcessId(peer.Process)==peer.Pid&&WaitForSingleObject(peer.Process,0)==258);
    uint actual;Require(GetNamedPipeClientProcessId(pipe,out actual)&&actual==peer.Pid);bool member;Require(IsProcessInJob(peer.Process,original.job,out member)&&member);
    FileTime begun,ended,kernel,user;Require(GetProcessTimes(peer.Process,out begun,out ended,out kernel,out user)&&begun.Ticks==peerCreated);OwnedRuntime.CheckOwner(peer.Process,original.owner);Check();
   }
   void ReleaseCompletedIo(){original.ParentBudget();Require(!pending);
    // 원 C에서는 event의 close부터 확인한다. 실패하면 event/data/OVERLAPPED 참조 모두 남긴다.
    if(original.inheritedRun!=null&&ioEvent!=null){original.CloseOwned(ioEvent);ioEvent=null;}
    Require(!pending);
    if(ioData!=IntPtr.Zero){Marshal.FreeHGlobal(ioData);ioData=IntPtr.Zero;}
    if(ioOverlapped!=IntPtr.Zero){Marshal.FreeHGlobal(ioOverlapped);ioOverlapped=IntPtr.Zero;}
    if(ioEvent!=null){ioEvent.Dispose();closeUnknown|=!ioEvent.IsInvalid&&(!ioEvent.CloseAttempted||!ioEvent.CloseSucceeded);ioEvent=null;}
   }
   uint Io(int operation,byte[] outbound,out byte[] inbound){
    Check();Require(!pending&&ioEvent==null&&ioData==IntPtr.Zero&&ioOverlapped==IntPtr.Zero&&!closeUnknown&&(operation==0||operation==1||operation==2)&&
     (operation==2?outbound!=null&&outbound.Length>=48&&outbound.Length<=4096:outbound==null));inbound=null;
    try{
     ioEvent=CreateEventW(IntPtr.Zero,true,false,null);Require(ioEvent!=null&&!ioEvent.IsInvalid);uint flags;Require(GetHandleInformation(ioEvent,out flags)&&flags==0);
     ioOverlapped=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(QaOverlapped)));Marshal.StructureToPtr(new QaOverlapped{Event=ioEvent.DangerousGetHandle()},ioOverlapped,false);
     if(operation!=0){ioData=Marshal.AllocHGlobal(4096);if(outbound!=null)Marshal.Copy(outbound,0,ioData,outbound.Length);}
     original.ParentBudget();uint transferred=0;bool success;pending=true;
     if(operation==0)success=ConnectNamedPipe(pipe,ioOverlapped);
     else if(operation==1)success=ReadQaPipe(pipe,ioData,4096,out transferred,ioOverlapped);
     else{Require(operation==2&&outbound!=null&&outbound.Length>=48&&outbound.Length<=4096);success=WriteQaPipe(pipe,ioData,(uint)outbound.Length,out transferred,ioOverlapped);}
     int error=success?0:Marshal.GetLastWin32Error();
     if(operation==0&&!success&&error==535){pending=false;return 0;}
     if(!success&&error!=997){pending=false;throw Denied();}
     if(success)pending=false;
     while(pending){Check();uint wait=WaitForSingleObject(ioEvent,(uint)original.ParentRemaining(25));Require(wait==0||wait==258);if(wait==0)break;}
     bool wasPending=pending;success=GetOverlappedResult(pipe,ioOverlapped,out transferred,false);error=success?0:Marshal.GetLastWin32Error();
     pending=!success&&(error==996||wasPending&&error!=995&&error!=109&&error!=232&&error!=234);Require(!pending&&success);Check();
     if(operation==1){Require(transferred>=48&&transferred<=4096);inbound=new byte[transferred];Marshal.Copy(ioData,inbound,0,(int)transferred);}
     if(operation==2)Require(transferred==outbound.Length);return transferred;
    }catch{failed=true;throw;}finally{if(!pending)ReleaseCompletedIo();}
   }
   byte[] Frame(byte role,byte op,byte[] payload){
    Check();Require(step<3);return QaFixedFrame(role,op,(uint)(step+1),binding,payload);
   }
   void Receive(byte op,byte[] payload){
    CheckPeer();byte[] received;Io(1,null,out received);Require(bytesUsed<=32768-received.Length);bytesUsed+=received.Length;
    byte[] expected=Frame(peerRole,op,payload);Require(QaEqualBytes(received,expected));step++;CheckPeer();
   }
   void SendPins(byte[] payload){
    CheckPeer();Require(step==1);byte[] frame=Frame(1,3,payload);Require(bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;
    byte[] unused;Io(2,frame,out unused);step++;CheckPeer();
   }
   internal void ReadOriginalPinAck(ProcessInformation child){
    original.Fresh(false);Require(peerRole==3&&!started&&!failed&&!closed&&pipe!=null&&!pipe.IsInvalid&&original.children.Contains(child));started=true;peer=child;
    deadline=Math.Min(45000,original.clock.ElapsedMilliseconds+10000);Check();FileTime begun,ended,kernel,user;
    Require(GetProcessTimes(child.Process,out begun,out ended,out kernel,out user));peerCreated=begun.Ticks;
    try{
     byte[] unused;Io(0,null,out unused);CheckPeer();Receive(1,new byte[0]);
     var slots=new List<IntPtr>();foreach(var entry in original.remotePinSlots){Require(Object.ReferenceEquals(entry.Item1,child)&&entry.Item3&&entry.Item2!=IntPtr.Zero&&entry.Item2!=new IntPtr(-1)&&entry.Item2!=new IntPtr(-2)&&!slots.Contains(entry.Item2));slots.Add(entry.Item2);}
     Require(slots.Count==3&&!original.transferCloseUnknown);byte[] staged;
     using(var memory=new MemoryStream())using(var writer=new BinaryWriter(memory)){
      writer.Write((uint)slots.Count);
      foreach(var entry in original.remotePinSlots){Fact fact=entry.Item4;Require(fact!=null);writer.Write(entry.Item2.ToInt64());writer.Write(fact.Volume);
       string[] id=fact.Id.Split('-');Require(id.Length==16);foreach(string part in id)writer.Write(Convert.ToByte(part,16));
       writer.Write(fact.Attributes);writer.Write(fact.Links);writer.Write(fact.Size);writer.Write(fact.Written);writer.Write((byte)(fact.Directory?1:0));}
      // 원 fixture의 고정 sentinel이다. W는 실제 원 handle에서 두 바이트를 읽어 이 hash와 대조한다.
      using(var hash=SHA256.Create())writer.Write(hash.ComputeHash(new byte[]{65,66}));writer.Flush();staged=memory.ToArray();Require(staged.Length==207);
     }
     SendPins(staged);byte[] acknowledgement=new byte[36];Buffer.BlockCopy(BitConverter.GetBytes((uint)slots.Count),0,acknowledgement,0,4);
     using(var hash=SHA256.Create())Buffer.BlockCopy(hash.ComputeHash(staged),0,acknowledgement,4,32);
     Receive(4,acknowledgement);Require(step==3);original.ChildPinTransferStatus="QA_ORIGINAL_PIN_ACK_RECEIVED_NOT_LIFETIME_VALIDATED";
    }catch{failed=true;original.ChildPinTransferStatus="QA_ORIGINAL_PIN_ACK_MISSING_OR_INVALID_PRESERVED";throw;}
   }
   internal bool CloseOriginalAfterExit(){
    Require(Environment.CurrentManagedThreadId==original.ownerThread);if(closed)return !closeUnknown;
    if(pending){
     // 취소 요청은 완료가 아니다. 같은 원 OVERLAPPED가 끝나기 전 메모리·event·pipe를 해제하지 않는다.
     original.ParentBudget();CancelIoEx(pipe,ioOverlapped);
     while(pending&&original.cleanupClock.ElapsedMilliseconds<15000){
      original.ParentBudget();uint count;bool done=GetOverlappedResult(pipe,ioOverlapped,out count,false);int error=done?0:Marshal.GetLastWin32Error();
      if(done||error==995||error==109||error==232||error==234){pending=false;break;}if(error!=996)break;uint wait=WaitForSingleObject(ioEvent,(uint)original.ParentRemaining(25));if(wait!=0&&wait!=258)break;
     }
    }
    if(pending){closeUnknown=true;if(!preserved){lock(preservedUnknown)preservedUnknown.Add(this);preserved=true;}return false;}
    try{original.ParentBudget();ReleaseCompletedIo();}catch{closeUnknown=true;if(!preserved){lock(preservedUnknown)preservedUnknown.Add(this);preserved=true;}return false;}
    try{original.ParentBudget();if(pipe!=null){original.CloseOwned(pipe);closeUnknown|=!pipe.IsInvalid&&(!pipe.CloseAttempted||!pipe.CloseSucceeded);}}catch{closeUnknown=true;}
    closed=true;return !closeUnknown;
   }
   internal bool RequestOriginalStop(){
    Require(Environment.CurrentManagedThreadId==original.ownerThread);
    if(!started||step!=3||failed||closed||pending||closeUnknown||peer==null)return false;
    try{
     long available=original.ParentRemaining(15000-original.cleanupClock.ElapsedMilliseconds);Require(available>0);
     deadline=Math.Min(45000,original.clock.ElapsedMilliseconds+Math.Min(5000,available));CheckPeer();
     byte[] frame=QaFixedFrame(1,6,4,binding,new byte[0]),unused;Require(bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;Io(2,frame,out unused);step=4;
     while(original.clock.ElapsedMilliseconds<deadline&&original.cleanupClock.ElapsedMilliseconds<15000){
      uint wait=WaitForSingleObject(peer.Process,(uint)original.ParentRemaining(25));Require(wait==0||wait==258);
      if(wait==0){uint code;Require(GetProcessId(peer.Process)==peer.Pid&&GetExitCodeProcess(peer.Process,out code)&&code==82);return true;}
      Check();
     }
    }catch{failed=true;}
    return false;
   }
   internal void AssertOriginalAcknowledged(){Require(started&&step==3&&!failed&&!closed&&!pending&&!closeUnknown);CheckPeer();}
   KernelHandle DuplicateGuardianSlot(long value,uint access){
    CheckPeer();Require(peerRole==2&&Object.ReferenceEquals(peer,original.originalGuardian)&&value>0);IntPtr copy;
    bool copied=DuplicateQaFromChild(peer.Process,new IntPtr(value),GetCurrentProcess(),out copy,access,false,0);
    if(!copied||copy==IntPtr.Zero||copy==new IntPtr(-1)||copy==new IntPtr(-2)){if(copy!=IntPtr.Zero)original.transferCloseUnknown=true;throw Denied();}
    var owned=new KernelHandle(copy);original.guardianCopies.Add(owned);uint flags;Require(GetHandleInformation(owned,out flags)&&flags==0);original.RequireExactAccess(owned,access);CheckPeer();return owned;
   }
   internal ProcessInformation CaptureOriginalWorker(ProcessInformation guardian){
    original.Fresh(true);Require(peerRole==2&&!started&&!failed&&!closed&&Object.ReferenceEquals(original.originalGuardian,guardian)&&original.children.Contains(guardian));started=true;peer=guardian;
    deadline=Math.Min(45000,original.clock.ElapsedMilliseconds+5000);Check();peerCreated=guardian.Created;Require(peerCreated>0);
    try{
     byte[] unused;Io(0,null,out unused);CheckPeer();Receive(1,new byte[0]);byte[] frame;Io(1,null,out frame);Require(bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;
     guardianCreated=QaFixedPayload(frame,2,2,2,binding);Require(guardianCreated.Length==28&&step==1);step=2;CheckPeer();
     long workerSlot=BitConverter.ToInt64(guardianCreated,0),jobSlot=BitConverter.ToInt64(guardianCreated,8),created=BitConverter.ToInt64(guardianCreated,20);uint pid=BitConverter.ToUInt32(guardianCreated,16);
     Require(workerSlot>0&&jobSlot>0&&workerSlot!=jobSlot&&pid>0&&pid!=guardian.Pid&&created>=guardian.Created&&created<original.until.ToFileTimeUtc());
     KernelHandle process=DuplicateGuardianSlot(workerSlot,0x101040u);Require(GetProcessId(process)==pid&&WaitForSingleObject(process,0)==258);OwnedRuntime.CheckOwner(process,original.owner);
     var image=new StringBuilder(8192);uint capacity=8192;Require(QueryFullProcessImageNameW(process,0,image,ref capacity)&&image.ToString()==QaFixedImageSpec.WorkerImage);
     FileTime begun,ended,kernel,user;Require(GetProcessTimes(process,out begun,out ended,out kernel,out user)&&begun.Ticks==created);
     // JC 소속을 먼저 확인한다. JC 밖 W에 대해 JG 관측 복제를 보유해 G 유실 뒤 살려 두지 않는다.
     bool member;Require(IsProcessInJob(process,original.job,out member)&&member);original.guardianQuery=DuplicateGuardianSlot(jobSlot,4);Require(IsProcessInJob(process,original.guardianQuery,out member)&&member);
     original.CheckOriginalGuardianJob(pid);var child=new ProcessInformation{Process=process,Thread=null,Pid=pid,Created=created,ObserverOnly=true,Guardian=guardian};
     original.children.Add(child);original.originalWorker=child;original.guardianCaptureConfirmed=true;original.GuardianStatus="ORIGINAL_G_W_JG_CAPTURED_NOT_OS_VALIDATED";original.Fresh(true);return child;
    }catch{failed=true;original.GuardianStatus="G_W_JG_CAPTURE_UNCONFIRMED_PRESERVED";throw;}
   }
   internal void ResumeOriginalWorker(){
    Require(peerRole==2&&step==2&&guardianCreated!=null&&original.guardianCaptureConfirmed&&original.originalWorker!=null&&original.remotePinSlots.Count==3);CheckPeer();
    byte[] data=new byte[36];Buffer.BlockCopy(BitConverter.GetBytes(3u),0,data,0,4);using(var hash=SHA256.Create())Buffer.BlockCopy(hash.ComputeHash(guardianCreated),0,data,4,32);
    byte[] frame=QaFixedFrame(1,5,3,binding,data),unused;Require(bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;Io(2,frame,out unused);step=3;CheckPeer();
    byte[] received;Io(1,null,out received);Require(bytesUsed<=32768-received.Length);bytesUsed+=received.Length;
    Require(QaEqualBytes(received,QaFixedFrame(2,7,4,binding,BitConverter.GetBytes(original.originalWorker.Pid))));step=4;CheckPeer();deadline=Math.Min(45000,original.clock.ElapsedMilliseconds+10000);original.GuardianStatus="ORIGINAL_G_RESUME_ACK_NOT_OS_VALIDATED";
   }
   internal void ArmOriginalGuardian(){
    Require(peerRole==2&&step==4&&original.guardianQuery!=null&&original.guardianQuery.IsClosed&&original.guardianQuery.CloseSucceeded&&!original.guardianQueryCloseUnknown);deadline=Math.Min(45000,original.clock.ElapsedMilliseconds+5000);CheckPeer();
    byte[] frame=QaFixedFrame(1,8,5,binding,new byte[0]),unused;Require(bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;Io(2,frame,out unused);step=5;
    byte[] received;Io(1,null,out received);Require(bytesUsed<=32768-received.Length);bytesUsed+=received.Length;Require(QaEqualBytes(received,QaFixedFrame(2,8,6,binding,new byte[0])));step=6;CheckPeer();original.GuardianStatus="ORIGINAL_G_ARMED_NOT_OS_VALIDATED";
   }
   internal void AssertOriginalCaptured(){Require(peerRole==2&&(step==4||step==6)&&original.guardianCaptureConfirmed);CheckPeer();}
   internal bool RequestGuardianStop(){
    if(peerRole!=2||step!=6||failed||closed||pending||closeUnknown)return false;
    try{
     long remaining=original.ParentRemaining(15000-original.cleanupClock.ElapsedMilliseconds);Require(remaining>0);deadline=Math.Min(45000,original.clock.ElapsedMilliseconds+Math.Min(5000,remaining));CheckPeer();
     byte[] frame=QaFixedFrame(1,6,7,binding,new byte[0]),unused;Require(bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;Io(2,frame,out unused);step=7;
     while(original.clock.ElapsedMilliseconds<deadline&&original.cleanupClock.ElapsedMilliseconds<15000){uint wait=WaitForSingleObject(peer.Process,(uint)original.ParentRemaining(25));Require(wait==0||wait==258);if(wait==0){uint code;Require(GetExitCodeProcess(peer.Process,out code)&&code==82);return true;}Check();}
    }catch{failed=true;}return false;
   }
  }
  internal static QaProcessProbe Begin(string id,string sha,DateTime start,DateTime end,QaStandalonePinRun originalRun=null){
   Require(QaAdapterConnected);Require(start.Kind==DateTimeKind.Utc&&end.Kind==DateTimeKind.Utc&&end>start&&(end-start).TotalMinutes<=30);
   Require(System.Text.RegularExpressions.Regex.IsMatch(id??"",@"\Ar1-[a-z0-9][a-z0-9-]{0,47}\z")&&System.Text.RegularExpressions.Regex.IsMatch(sha??"",@"\A[a-f0-9]{40}\z"));
   var probe=new QaProcessProbe(id,sha,start,end);
   if(originalRun!=null){originalRun.AssertOriginal(id,sha,start,end);probe.inheritedRun=originalRun;probe.imageSpec=originalRun.OriginalImageSpec();probe.imageSpec.AssertSource(sha);}
   try{probe.Acquire();probe.AcquisitionStatus="QA_ORIGINAL_JOB_ACQUIRED_NOT_OS_VALIDATED";}catch{probe.faulted=true;probe.AcquisitionStatus="QA_PARTIAL_ACQUISITION_PRESERVED_UNCONFIRMED";}
   return probe;
  }
  void Fresh(bool starting){ParentBudget();
   DateTime wall=DateTime.UtcNow;TimeSpan elapsed=clock.Elapsed;
   Require(Environment.CurrentManagedThreadId==ownerThread&&!closed&&!faulted&&!terminationRequested&&acquired>=from&&(until-acquired).TotalMilliseconds>=75000&&wall>=lastWall&&wall<until&&elapsed>=lastElapsed&&elapsed.TotalMilliseconds<60000);
   if(starting)Require(elapsed.TotalMilliseconds<5000&&(until-wall).TotalMilliseconds>=70000);
   lastWall=wall;lastElapsed=elapsed;
  }
  void Acquire(){
   Fresh(false);using(var identity=WindowsIdentity.GetCurrent())owner=identity.User;Require(owner!=null);
   if(imageSpec!=null){observedControllerDigest=PinFixedQaImage(QaFixedImageSpec.ControllerImage);observedWorkerDigest=PinFixedQaImage(QaFixedImageSpec.WorkerImage);Require(observedWorkerDigest==imageSpec.WorkerDigestHex());}
   else{
   KernelHandle at=CreateFileW(@"\\?\C:\",ReadControl|ReadAttributes|Synchronize|0x20u,ShareRead|ShareWrite,IntPtr.Zero,3,BackupSemantics|OpenReparse,IntPtr.Zero);
   imagePins.Add(at);Read(at,@"C:\",true);RequireNtfs(at);string expected=@"C:\";
   foreach(string name in new[]{"Program Files","PowerShell","7","pwsh.exe"}){Fresh(false);expected=Path.Combine(expected,name);at=Relative(at,name,name!="pwsh.exe",false,owner);imagePins.Add(at);Read(at,expected,name!="pwsh.exe");}
   SafeFileHandle copy;Require(DuplicateHandle(GetCurrentProcess(),at,GetCurrentProcess(),out copy,0,false,2));
   using(copy)using(var file=new FileStream(copy,FileAccess.Read))using(var hash=SHA256.Create())Require(BitConverter.ToString(hash.ComputeHash(file)).Replace("-","").ToLowerInvariant()==ImageHash);
   }
   Fresh(false);job=CreateJobObjectW(IntPtr.Zero,null);Require(job!=null&&!job.IsInvalid);uint flags;Require(GetHandleInformation(job,out flags)&&flags==0);
   var limits=new ExtendedLimits{Basic=new BasicLimits{Flags=0x2000u|0x8u,ActiveProcesses=2}};uint size=(uint)Marshal.SizeOf(typeof(ExtendedLimits));Require(SetInformationJobObject(job,9,ref limits,size));
   IntPtr buffer=Marshal.AllocHGlobal((int)size);
   try{uint returned;Require(QueryInformationJobObject(job,9,buffer,size,out returned)&&returned==size);var actual=(ExtendedLimits)Marshal.PtrToStructure(buffer,typeof(ExtendedLimits));Require(actual.Basic.Flags==limits.Basic.Flags&&actual.Basic.ActiveProcesses==2);}finally{Marshal.FreeHGlobal(buffer);}
   Require(ActiveCount()==0);Fresh(false);
  }
  string PinFixedQaImage(string path){
   Fresh(false);Require(imageSpec!=null&&(path==QaFixedImageSpec.ControllerImage||path==QaFixedImageSpec.WorkerImage));
   KernelHandle at=CreateFileW(@"\\?\D:\",ReadControl|ReadAttributes|Synchronize|0x20u,ShareRead|ShareWrite,IntPtr.Zero,3,BackupSemantics|OpenReparse,IntPtr.Zero);imagePins.Add(at);Read(at,@"D:\",true);RequireNtfs(at);
   string[] names=path.Substring(3).Split('\\');string expected=@"D:\";
   for(int i=0;i<names.Length;i++){Fresh(false);expected=Path.Combine(expected,names[i]);at=Relative(at,names[i],i<names.Length-1,false,owner);imagePins.Add(at);Read(at,expected,i<names.Length-1);if(expected.StartsWith(DataRoot,StringComparison.Ordinal))Security(at,owner,true);}
   Fact before=Read(at,path,false);Require(before.Size>0&&before.Size<=4194304);string digest;
   // hash용 wrapper는 비소유 view다. 실제 OS handle은 선등록 imagePins의 원 KernelHandle만 소유·회수한다.
   using(var view=new SafeFileHandle(at.DangerousGetHandle(),false))using(var file=new FileStream(view,FileAccess.Read))using(var hash=SHA256.Create())digest=BitConverter.ToString(hash.ComputeHash(file)).Replace("-","").ToLowerInvariant();
   Require(Same(before,Read(at,path,false)));Fresh(false);return digest;
  }
  internal string[] ImageSnapshot(){Require(Environment.CurrentManagedThreadId==ownerThread);return new[]{imageSpec==null?"LEGACY_FIXED_SLEEP_IMAGE_NOT_ACCEPTANCE":"FIXED_C_GW_IMAGE_INTEGRITY_NOT_ACCEPTANCE",observedControllerDigest,observedWorkerDigest,"EXTERNAL_ARTIFACT_TRUST_NOT_CONNECTED"};}
  internal string[] GuardianSnapshot(){Require(Environment.CurrentManagedThreadId==ownerThread);return new[]{GuardianStatus??"G_NOT_CREATED",guardianCaptureConfirmed?"ORIGINAL_G_W_CAPTURED":"G_W_CAPTURE_NOT_CONFIRMED",guardianQuery!=null&&guardianQuery.IsClosed&&guardianQuery.CloseSucceeded&&!guardianQueryCloseUnknown?"ORIGINAL_JG_QUERY_COPY_CLOSED":"JG_QUERY_COPY_CLOSE_NOT_CONFIRMED","G_BODY_SOURCE_LINKED_NOT_OS_VALIDATED","NOT_OS_VALIDATED"};}
  void RequireExactAccess(KernelHandle handle,uint expected){
   IntPtr buffer=Marshal.AllocHGlobal(1024);try{uint returned;Require(NtQueryObject(handle,0,buffer,1024,out returned)==0&&returned>=8&&returned<=1024&&unchecked((uint)Marshal.ReadInt32(buffer,4))==expected);}finally{Marshal.FreeHGlobal(buffer);}
  }
  void CheckOriginalGuardianJob(uint workerPid){
   Require(guardianQuery!=null&&!guardianQuery.IsInvalid&&!guardianQuery.IsClosed);uint size=(uint)Marshal.SizeOf(typeof(ExtendedLimits));IntPtr buffer=Marshal.AllocHGlobal((int)size);
   try{uint returned;Require(QueryInformationJobObject(guardianQuery,9,buffer,size,out returned)&&returned==size);var limits=(ExtendedLimits)Marshal.PtrToStructure(buffer,typeof(ExtendedLimits));Require(limits.Basic.Flags==(0x2000u|0x8u)&&limits.Basic.ActiveProcesses==1);}finally{Marshal.FreeHGlobal(buffer);}
   buffer=Marshal.AllocHGlobal(8+IntPtr.Size);try{uint returned;Require(QueryInformationJobObject(guardianQuery,3,buffer,(uint)(8+IntPtr.Size),out returned)&&returned>=8&&returned<=8+IntPtr.Size&&Marshal.ReadInt32(buffer)==1&&Marshal.ReadInt32(buffer,4)==1&&Marshal.ReadIntPtr(buffer,8).ToInt64()==workerPid);}finally{Marshal.FreeHGlobal(buffer);}
  }
  void CloseOriginalGuardianQuery(){
   Require(Environment.CurrentManagedThreadId==ownerThread&&guardianCaptureConfirmed&&guardianQuery!=null&&!guardianQueryCloseUnknown);
   ParentBudget();CloseOwned(guardianQuery);guardianQueryCloseUnknown=!guardianQuery.CloseAttempted||!guardianQuery.CloseSucceeded;Require(!guardianQueryCloseUnknown);GuardianStatus="ORIGINAL_JG_QUERY_COPY_CLOSED_NOT_OS_VALIDATED";
  }
  int ActiveCount(){
   Require(job!=null&&!job.IsInvalid&&!job.IsClosed);IntPtr buffer=Marshal.AllocHGlobal(8+2*IntPtr.Size);
   try{uint returned;Require(QueryInformationJobObject(job,3,buffer,(uint)(8+2*IntPtr.Size),out returned)&&returned>=8&&returned<=8+2*IntPtr.Size);int total=Marshal.ReadInt32(buffer),listed=Marshal.ReadInt32(buffer,4);Require(total>=0&&total<=2&&listed==total);for(int i=0;i<listed;i++){long pid=Marshal.ReadIntPtr(buffer,8+i*IntPtr.Size).ToInt64();Require(pid>0&&pid<=UInt32.MaxValue&&children.Exists(child=>child.Pid==(uint)pid));}return total;}
   finally{Marshal.FreeHGlobal(buffer);}
  }
  bool CloseTransferChecks(){
   Require(Environment.CurrentManagedThreadId==ownerThread);bool unknown=transferCloseUnknown;
   for(int i=transferChecks.Count-1;i>=0;i--){var check=transferChecks[i];try{ParentBudget();CloseOwned(check);unknown|=!check.CloseAttempted||!check.CloseSucceeded;}catch{unknown=true;if(inheritedRun!=null)throw;}}
   transferCloseUnknown=unknown;return !unknown;
  }
  // 원 factory가 아직 resume하지 않은 자기 자식만 target이다. 외부 PID/handle/직렬화된 슬롯을 받지 않는다.
  internal void StageOriginalReadPin(KernelHandle source,string path,bool directory){
   Fresh(true);Require(QaExclusiveSpawnHostConnected&&stagingChild!=null&&stagingRun!=null&&children.Contains(stagingChild)&&remotePinSlots.Count<16);
   stagingRun.AssertOriginal(runId,commit,from,until);uint flags;Require(GetHandleInformation(source,out flags)&&flags==0);QaRequireReadOwnership(source);Fact before=Read(source,path,directory);
   Require(WaitForSingleObject(stagingChild.Process,0)==258);IntPtr remote;
   ChildPinTransferStatus="QA_DIRECT_PIN_TRANSFER_UNCONFIRMED";
   bool copied=DuplicateQaIntoChild(GetCurrentProcess(),source,stagingChild.Process,out remote,0,false,2);remotePinSlots.Add(Tuple.Create(stagingChild,remote,copied,before));
   // target의 숫자는 C의 SafeHandle로 감싸거나 C에서 CloseHandle하지 않는다. target 종료까지 원 목록에 남긴다.
   Require(copied&&remote!=IntPtr.Zero&&remote!=new IntPtr(-1)&&remote!=new IntPtr(-2));
   try{
    IntPtr raw;bool observed=DuplicateQaFromChild(stagingChild.Process,remote,GetCurrentProcess(),out raw,0,false,2);
    if(!observed||raw==IntPtr.Zero||raw==new IntPtr(-1)||raw==new IntPtr(-2)){
     // 실패 출력의 숫자는 소유권이 아니다. 불명 local 슬롯을 추정 close하지 않는다.
     if(raw!=IntPtr.Zero)transferCloseUnknown=true;throw Denied();
    }
    var check=new KernelHandle(raw);transferChecks.Add(check);
    Require(GetHandleInformation(check,out flags)&&flags==0);QaRequireReadOwnership(check);Require(Same(before,Read(check,path,directory)));Fresh(true);
   }finally{Require(CloseTransferChecks());}
  }
  internal void StartFixedSleepProbe(QaFixtureLease.QaChildPin pins=null,QaStandalonePinRun pinRun=null){
   try{
    Fresh(true);Require(AcquisitionStatus=="QA_ORIGINAL_JOB_ACQUIRED_NOT_OS_VALIDATED"&&children.Count<2&&(pins==null)==(pinRun==null));
    IntPtr list=IntPtr.Zero,value=IntPtr.Zero,environment=IntPtr.Zero;bool initialized=false;
    try{
     if(pins!=null){ChildPinTransferStatus="QA_CHILD_PIN_BLOCKED_PROCESS_WIDE_INHERITANCE_UNVERIFIED";Require(QaExclusiveSpawnHostConnected&&pinRun!=null&&workerChannel==null&&guardianChannel==null&&originalPins==null);pinRun.AssertOriginal(runId,commit,from,until);originalPins=pins;workerChannel=new QaOriginalWorkerChannel(this);workerChannel.Open();guardianChannel=new QaOriginalWorkerChannel(this,2);guardianChannel.Open();}
     uint attributeCount=1u;
     UIntPtr size=UIntPtr.Zero;bool first=InitializeProcThreadAttributeList(IntPtr.Zero,attributeCount,0,ref size);int error=Marshal.GetLastWin32Error();Require(!first&&error==122&&size.ToUInt64()>0&&size.ToUInt64()<=1048576);
     list=Marshal.AllocHGlobal(checked((int)size.ToUInt64()));Require(InitializeProcThreadAttributeList(list,attributeCount,0,ref size));initialized=true;
     value=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(value,job.DangerousGetHandle());Require(UpdateProcThreadAttribute(list,0,new UIntPtr(0x2000d),value,new UIntPtr((uint)IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
     // 부모 환경/Secret/profile을 전달하지 않는다. 고정 .NET sleep만 실행하며 사용자 문자열은 없다.
     environment=Marshal.StringToHGlobalUni("DOTNET_EnableDiagnostics=0\0POWERSHELL_TELEMETRY_OPTOUT=1\0SystemRoot=C:\\Windows\0WINDIR=C:\\Windows\0\0");
     var startup=new StartupEx{Startup=new StartupInfo{Size=(uint)Marshal.SizeOf(typeof(StartupEx))},Attributes=list};NativeProcessInformation raw;
     string fixedImage=Image,arguments=" -NoLogo -NoProfile -NonInteractive -Command \"[System.Threading.Thread]::Sleep(45000)\"",workingDirectory=@"C:\Program Files\PowerShell\7";
     if(pins!=null){Require(imageSpec!=null&&observedWorkerDigest==imageSpec.WorkerDigestHex());fixedImage=QaFixedImageSpec.WorkerImage;workingDirectory=QaFixedImageSpec.ArtifactRoot;arguments=" GUARDIAN "+runId+" "+commit+" "+from.ToString("o",System.Globalization.CultureInfo.InvariantCulture)+" "+until.ToString("o",System.Globalization.CultureInfo.InvariantCulture)+" "+guardianChannel.OriginalPipeId()+" "+workerChannel.OriginalPipeId();}
     DateTime requested=DateTime.UtcNow;Fresh(true);
     Require(CreateProcessW(fixedImage,new StringBuilder("\""+fixedImage+"\""+arguments),IntPtr.Zero,IntPtr.Zero,false,0x4u|0x80000u|0x8000000u|0x400u,environment,workingDirectory,ref startup,out raw));
     var child=new ProcessInformation{Process=new KernelHandle(raw.Process),Thread=new KernelHandle(raw.Thread),Pid=raw.Pid};children.Add(child);
     Require(!child.Process.IsInvalid&&!child.Thread.IsInvalid);uint processFlags,threadFlags;Require(GetHandleInformation(child.Process,out processFlags)&&processFlags==0&&GetHandleInformation(child.Thread,out threadFlags)&&threadFlags==0);bool member;Require(IsProcessInJob(child.Process,job,out member)&&member&&GetProcessId(child.Process)==child.Pid);
     var actual=new StringBuilder(8192);uint capacity=8192;Require(QueryFullProcessImageNameW(child.Process,0,actual,ref capacity)&&actual.ToString()==fixedImage);OwnedRuntime.CheckOwner(child.Process,owner);
     FileTime begun,ended,kernel,user;Require(GetProcessTimes(child.Process,out begun,out ended,out kernel,out user)&&begun.Ticks>=requested.ToFileTimeUtc()&&begun.Ticks<until.ToFileTimeUtc());child.Created=begun.Ticks;
     Require(ActiveCount()<=children.Count);Fresh(true);
     Fresh(true);Require(ResumeThread(child.Thread)==1);
     if(pins!=null){
      originalGuardian=child;GuardianStatus="ORIGINAL_G_CAPTURED_NOT_OS_VALIDATED";ProcessInformation worker=guardianChannel.CaptureOriginalWorker(child);
      stagingChild=worker;stagingRun=pinRun;try{Require(pins.StageIntoOriginalChild(this,runId,commit,from,until,owner,pinRun)==3);}finally{stagingChild=null;stagingRun=null;}ChildPinTransferStatus="QA_DIRECT_PIN_STAGED_WORKER_ACK_MISSING";
      guardianChannel.ResumeOriginalWorker();workerChannel.ReadOriginalPinAck(worker);CloseOriginalGuardianQuery();
     }
    }finally{stagingChild=null;stagingRun=null;if(initialized)DeleteProcThreadAttributeList(list);if(list!=IntPtr.Zero)Marshal.FreeHGlobal(list);if(value!=IntPtr.Zero)Marshal.FreeHGlobal(value);if(environment!=IntPtr.Zero)Marshal.FreeHGlobal(environment);}
   }catch{faulted=true;throw;}
  }
  internal string ObserveOriginalJobMembership(){
   try{
    Fresh(false);Require(AcquisitionStatus=="QA_ORIGINAL_JOB_ACQUIRED_NOT_OS_VALIDATED"&&children.Count>0&&ActiveCount()==children.Count);
    foreach(var child in children){bool member;Require(child.Process!=null&&!child.Process.IsInvalid&&!child.Process.IsClosed&&GetProcessId(child.Process)==child.Pid&&WaitForSingleObject(child.Process,0)==258&&IsProcessInJob(child.Process,job,out member)&&member);}
    Fresh(false);return "QA_ORIGINAL_JOB_MEMBERSHIP_OBSERVED_NOT_OS_VALIDATED";
   }catch{faulted=true;return "QA_JOB_MEMBERSHIP_UNCONFIRMED";}
  }
  internal void AssertOriginalWorkerAck(QaFixtureLease.QaChildPin pins){
   Fresh(false);Require(Object.ReferenceEquals(originalPins,pins)&&children.Count==2&&originalWorker!=null&&originalGuardian!=null&&guardianCaptureConfirmed&&guardianQuery!=null&&guardianQuery.IsClosed&&guardianQuery.CloseSucceeded&&!guardianQueryCloseUnknown&&remotePinSlots.Count==3&&transferChecks.Count==3&&workerChannel!=null&&!transferCloseUnknown&&ChildPinTransferStatus=="QA_ORIGINAL_PIN_ACK_RECEIVED_NOT_LIFETIME_VALIDATED");
   Require(CloseTransferChecks());guardianChannel.AssertOriginalCaptured();workerChannel.AssertOriginalAcknowledged();Fresh(false);
  }
  internal void AssertOriginalWorkerStopped(QaFixtureLease.QaChildPin pins){
   Require(Environment.CurrentManagedThreadId==ownerThread&&!closed&&terminationRequested&&Object.ReferenceEquals(originalPins,pins)&&children.Count==2&&originalWorker!=null&&guardianCaptureConfirmed&&!guardianQueryCloseUnknown&&stopStatus=="ORIGINAL_STOP_EXIT82_OBSERVED"&&!jobFallbackRequested&&!transferCloseUnknown);
   DateTime wall=DateTime.UtcNow;TimeSpan elapsed=clock.Elapsed;Require(wall>=lastWall&&wall<until&&elapsed>=lastElapsed&&elapsed.TotalMilliseconds<45000);lastWall=wall;lastElapsed=elapsed;
   foreach(var child in children){uint code;Require(WaitForSingleObject(child.Process,0)==0&&GetExitCodeProcess(child.Process,out code)&&code==82);}Require(ActiveCount()==0);
  }
  internal string ObserveOriginalPinLifetime(QaFixtureLease.QaChildPin pins){
   Fresh(false);Require(!lifetimeAttempted&&Object.ReferenceEquals(originalPins,pins));lifetimeAttempted=true;
   try{
    AssertOriginalWorkerAck(pins);pins.ReleaseStrongForOriginalWorker(this);guardianChannel.ArmOriginalGuardian();pins.ObserveOriginalWorkerDenial(this);
    Require(StopOwnedQaAndObserve()=="QA_ORIGINAL_EXIT_OBSERVED_NOT_OS_VALIDATED");AssertOriginalWorkerStopped(pins);pins.ObserveControlAfterOriginalWorkerExit(this);
    return "QA_CHILD_PIN_CONTROL_SEQUENCE_RECORDED_NOT_OS_VALIDATED";
   }catch{faulted=true;return "QA_CHILD_PIN_CONTROL_SEQUENCE_INCONCLUSIVE_PRESERVED";}
  }
  internal string ObserveOriginalExit(){
   try{Require(Environment.CurrentManagedThreadId==ownerThread&&!closed&&job!=null&&children.Count>0);foreach(var child in children)if(WaitForSingleObject(child.Process,0)!=0)return "QA_EXIT_UNCONFIRMED";Require(ActiveCount()==0);return "QA_ORIGINAL_EXIT_OBSERVED_NOT_OS_VALIDATED";}catch{return "QA_EXIT_UNCONFIRMED";}
  }
  internal string StopOwnedQaAndObserve(){ParentBudget();
   Require(Environment.CurrentManagedThreadId==ownerThread&&!closed);
   if(!cleanupClock.IsRunning)cleanupClock.Start();
   if(terminationRequested)return children.Count==0?"QA_NO_ORIGINAL_PROCESS_TO_STOP":ObserveOriginalExit();
   // 고정 STOP은 ACK 뒤 한 번뿐이며 현재 15초 회수 예산 안이다. 응답 자체를 exit/Job0으로 대신하지 않는다.
   stopStatus="STOP_OR_TERMINATION_UNCONFIRMED";bool stopped=workerChannel!=null&&workerChannel.RequestOriginalStop();if(stopped&&guardianChannel!=null)stopped=guardianChannel.RequestGuardianStop();terminationRequested=true;
   if(stopped&&ObserveOriginalExit()=="QA_ORIGINAL_EXIT_OBSERVED_NOT_OS_VALIDATED"){
    try{RecordOriginalExitCodes();Require(children.Count==2&&originalExitCodes[0]=="00000052"&&originalExitCodes[1]=="00000052");stopStatus="ORIGINAL_STOP_EXIT82_OBSERVED";return "QA_ORIGINAL_EXIT_OBSERVED_NOT_OS_VALIDATED";}catch{faulted=true;return "QA_EXIT_UNCONFIRMED";}
   }
   if(children.Count==0){stopStatus="NO_ORIGINAL_PROCESS_TO_STOP";return "QA_NO_ORIGINAL_PROCESS_TO_STOP";}
   if(AcquisitionStatus!="QA_ORIGINAL_JOB_ACQUIRED_NOT_OS_VALIDATED")return "QA_EXIT_UNCONFIRMED";
   try{Require(QaAdapterConnected&&job!=null&&!job.IsInvalid);ParentBudget();jobFallbackRequested=true;Require(TerminateJobObject(job,124));foreach(var child in children){long remaining=ParentRemaining(15000-cleanupClock.ElapsedMilliseconds);Require(remaining>0&&WaitForSingleObject(child.Process,(uint)remaining)==0);}Require(ActiveCount()==0);RecordOriginalExitCodes();stopStatus="JOB_TERMINATION_124_REQUESTED_ORIGINAL_EXIT_OBSERVED";return "QA_ORIGINAL_EXIT_OBSERVED_NOT_OS_VALIDATED";}catch{faulted=true;return "QA_EXIT_UNCONFIRMED";}
  }
  void RecordOriginalExitCodes(){
   Require(Environment.CurrentManagedThreadId==ownerThread&&children.Count>0&&children.Count<=2);
   for(int i=0;i<children.Count;i++){uint code=0;Require(WaitForSingleObject(children[i].Process,0)==0&&GetExitCodeProcess(children[i].Process,out code));string observed=code.ToString("x8",System.Globalization.CultureInfo.InvariantCulture);Require(originalExitCodes[i]=="NOT_OBSERVED"||originalExitCodes[i]==observed);originalExitCodes[i]=observed;}
  }
  internal string[] StopSnapshot(){Require(Environment.CurrentManagedThreadId==ownerThread);return new[]{stopStatus,jobFallbackRequested?"JOB_FALLBACK_REQUESTED":"FALLBACK_NOT_REQUESTED",originalExitCodes[0],originalExitCodes[1]};}
  internal string PollOwnedQa(){
   Require(Environment.CurrentManagedThreadId==ownerThread&&!closed);
   // 호출 host의 watchdog이 필요하다. 동기 kernel 호출을 물리적으로 60초 안에 취소한다는 보장은 아니다.
   try{Fresh(false);}catch{return StopOwnedQaAndObserve();}return ObserveOriginalExit();
  }
  internal string CloseAfterObservedExit(){ParentBudget();
   Require(Environment.CurrentManagedThreadId==ownerThread);if(closed)return closeUnknown?"QA_CLOSE_UNCONFIRMED":"QA_OWN_HANDLES_CLOSED_NOT_OS_VALIDATED";
   if(job!=null&&!job.IsInvalid){if(children.Count>0&&ObserveOriginalExit()!="QA_ORIGINAL_EXIT_OBSERVED_NOT_OS_VALIDATED")return "QA_EXIT_UNCONFIRMED";try{Require(ActiveCount()==0);}catch{return "QA_EXIT_UNCONFIRMED";}}
   if(guardianChannel!=null&&!guardianCaptureConfirmed)return "QA_CLOSE_UNCONFIRMED";
   if(!cleanupClock.IsRunning)cleanupClock.Start();
   if(workerChannel!=null&&!workerChannel.CloseOriginalAfterExit())return "QA_CLOSE_UNCONFIRMED";
   if(guardianChannel!=null&&!guardianChannel.CloseOriginalAfterExit())return "QA_CLOSE_UNCONFIRMED";
   closed=true;closeUnknown=true;bool unknown=!CloseTransferChecks();
   foreach(var child in children){try{if(child.Thread!=null){ParentBudget();CloseOwned(child.Thread);unknown|=!child.Thread.CloseSucceeded;}else Require(child.ObserverOnly&&Object.ReferenceEquals(child.Guardian,originalGuardian)&&Object.ReferenceEquals(child,originalWorker));}catch{unknown=true;if(inheritedRun!=null)throw;}try{ParentBudget();CloseOwned(child.Process);unknown|=!child.Process.CloseSucceeded;}catch{unknown=true;if(inheritedRun!=null)throw;}}
   foreach(var copy in guardianCopies)try{ParentBudget();CloseOwned(copy);unknown|=!copy.CloseAttempted||!copy.CloseSucceeded;}catch{unknown=true;if(inheritedRun!=null)throw;}
   unknown|=guardianQueryCloseUnknown;
   for(int i=imagePins.Count-1;i>=0;i--){var pin=imagePins[i];try{if(pin!=null){ParentBudget();CloseOwned(pin);unknown|=!pin.IsInvalid&&!pin.CloseSucceeded;}}catch{unknown=true;if(inheritedRun!=null)throw;}}
   try{if(job!=null){ParentBudget();CloseOwned(job);unknown|=!job.IsInvalid&&!job.CloseSucceeded;}}catch{unknown=true;if(inheritedRun!=null)throw;}
   closeUnknown=unknown;return unknown?"QA_CLOSE_UNCONFIRMED":"QA_OWN_HANDLES_CLOSED_NOT_OS_VALIDATED";
  }
 }
 // 고정 worker는 원 slot의 읽기 검증·고정 응답/대기/close만 한다. 파일 open/write·spawn·Job 채택은 없다.
 sealed class QaFixedPinWorker {
  static QaFixedPinWorker originalWorker;
  readonly int ownerThread=Environment.CurrentManagedThreadId;readonly Stopwatch clock=Stopwatch.StartNew();
  readonly DateTime issued,until;readonly string runId,pipeId,sourceCommit,workerPipeId;readonly byte[] binding;readonly List<KernelHandle> pins=new List<KernelHandle>(),ownImagePins=new List<KernelHandle>();readonly bool guardianMode;
  KernelHandle innerJob;ProcessInformation ownedWorker;bool workerAttempted,unknownCreateOutput;uint? observedWorkerExit;
  readonly Stopwatch cleanupClock=new Stopwatch();
  KernelHandle pipe,ioEvent;IntPtr ioData,ioOverlapped;bool pending,closeUnknown;long deadline;DateTime lastWall;int bytesUsed;
  QaFixedPinWorker(string run,string commit,DateTime start,DateTime end,string name,string workerName){
   runId=run;sourceCommit=commit;issued=start;until=end;pipeId=name;workerPipeId=workerName;guardianMode=workerName!=null;lastWall=DateTime.UtcNow;binding=QaRunBinding(run,commit,start,end);
  }
  internal static int RunOnce(string run,string commit,DateTime start,DateTime end,string name,string workerName=null){
   RequireStandaloneQaEntry();Require(QaExclusiveSpawnHostConnected&&IntPtr.Size==8&&BitConverter.IsLittleEndian);
   Require(System.Text.RegularExpressions.Regex.IsMatch(name??"",@"\A[a-f0-9]{32}\z")&&System.Text.RegularExpressions.Regex.IsMatch(run??"",@"\Ar1-[a-z0-9][a-z0-9-]{0,47}\z")&&System.Text.RegularExpressions.Regex.IsMatch(commit??"",@"\A[a-f0-9]{40}\z")&&start.Kind==DateTimeKind.Utc&&end.Kind==DateTimeKind.Utc&&end>start&&(end-start).TotalMinutes<=30&&DateTime.UtcNow>=start&&(end-DateTime.UtcNow).TotalSeconds>=75);
   Require(workerName==null||System.Text.RegularExpressions.Regex.IsMatch(workerName,@"\A[a-f0-9]{32}\z")&&workerName!=name);
   QaFixedImageSpec.RequireWorker(commit);var value=new QaFixedPinWorker(run,commit,start,end,name,workerName);Require(System.Threading.Interlocked.CompareExchange(ref originalWorker,value,null)==null);return value.Run();
  }
  void Fresh(){
   DateTime now=DateTime.UtcNow;Require(Environment.CurrentManagedThreadId==ownerThread&&now>=lastWall&&now>=issued&&now<until&&clock.ElapsedMilliseconds<45000);lastWall=now;
   if(clock.ElapsedMilliseconds>=deadline)throw new TimeoutException();
  }
  void ReleaseCompletedIo(){
   Require(!pending);if(ioData!=IntPtr.Zero){Marshal.FreeHGlobal(ioData);ioData=IntPtr.Zero;}if(ioOverlapped!=IntPtr.Zero){Marshal.FreeHGlobal(ioOverlapped);ioOverlapped=IntPtr.Zero;}
   if(ioEvent!=null){ioEvent.Dispose();closeUnknown|=!ioEvent.IsInvalid&&(!ioEvent.CloseAttempted||!ioEvent.CloseSucceeded);ioEvent=null;}
  }
  byte[] Io(byte[] frame){
   Fresh();Require(!pending&&!closeUnknown&&ioData==IntPtr.Zero&&ioOverlapped==IntPtr.Zero&&ioEvent==null&&(frame==null||frame.Length>=48&&frame.Length<=4096));
   try{
    ioEvent=CreateEventW(IntPtr.Zero,true,false,null);Require(ioEvent!=null&&!ioEvent.IsInvalid);uint flags;Require(GetHandleInformation(ioEvent,out flags)&&flags==0);
    ioOverlapped=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(QaOverlapped)));Marshal.StructureToPtr(new QaOverlapped{Event=ioEvent.DangerousGetHandle()},ioOverlapped,false);ioData=Marshal.AllocHGlobal(4096);
    if(frame!=null){Require(bytesUsed<=32768-frame.Length);bytesUsed+=frame.Length;Marshal.Copy(frame,0,ioData,frame.Length);}
    uint count;pending=true;bool ok=frame==null?ReadQaPipe(pipe,ioData,4096,out count,ioOverlapped):WriteQaPipe(pipe,ioData,(uint)frame.Length,out count,ioOverlapped);int error=ok?0:Marshal.GetLastWin32Error();
    if(!ok&&error!=997){pending=false;throw Denied();}if(ok)pending=false;
    while(pending){Fresh();uint wait=WaitForSingleObject(ioEvent,25);Require(wait==0||wait==258);if(wait==0)break;}
    bool wasPending=pending;ok=GetOverlappedResult(pipe,ioOverlapped,out count,false);error=ok?0:Marshal.GetLastWin32Error();
    pending=!ok&&(error==996||wasPending&&error!=995&&error!=109&&error!=232&&error!=234);Require(!pending&&ok);Fresh();
    if(frame!=null){Require(count==frame.Length);return null;}
    Require(count>=48&&count<=4096&&bytesUsed<=32768-count);bytesUsed+=(int)count;byte[] result=new byte[count];Marshal.Copy(ioData,result,0,result.Length);return result;
   }finally{if(!pending)ReleaseCompletedIo();}
  }
  void CaptureOriginalPins(byte[] staged){
   Require(staged!=null&&staged.Length==207&&BitConverter.ToUInt32(staged,0)==3);var seen=new HashSet<long>();
   string root=DataRoot+@"\development-recovery-bootstrap-20261025-01\os-qa\"+runId;string[] paths={root,root+@"\OUTSIDE_WRITE",root+@"\OUTSIDE_WRITE\unselected.txt"};
   using(var memory=new MemoryStream(staged,false))using(var reader=new BinaryReader(memory)){
    Require(reader.ReadUInt32()==3);ulong volume=0;
    for(int i=0;i<3;i++){
     Fresh();long raw=reader.ReadInt64();Require(raw>0&&seen.Add(raw)&&new IntPtr(raw)!=pipe.DangerousGetHandle());ulong declaredVolume=reader.ReadUInt64();byte[] id=reader.ReadBytes(16);Require(id.Length==16);
     var expected=new Fact{Volume=declaredVolume,Id=BitConverter.ToString(id),Attributes=reader.ReadUInt32(),Links=reader.ReadUInt32(),Size=reader.ReadInt64(),Written=reader.ReadInt64(),Path=paths[i],Directory=i<2};
     Require(reader.ReadByte()==(i<2?1:0));if(i==0)volume=declaredVolume;Require(volume==declaredVolume&&(i<2||expected.Size==2&&expected.Links==1));
     // 미검증 숫자를 소유 핸들로 닫지 않는다. 원 고정 경로/종류/ID·최소 읽기 접근 확인 후만 자기 목록에 채택한다.
     using(var view=new KernelHandle(new IntPtr(raw),false)){
      uint flags;Require(GetHandleInformation(view,out flags)&&flags==0);QaRequireReadOwnership(view);Require(Same(expected,Read(view,paths[i],i<2)));
     }
     pins.Add(new KernelHandle(new IntPtr(raw)));Fresh();
    }
    byte[] expectedHash=reader.ReadBytes(32);Require(expectedHash.Length==32&&memory.Position==memory.Length);long position;uint read;byte[] actual=new byte[2];
    Require(pins.Count==3&&SetFilePointerEx(pins[2],0,out position,0)&&position==0&&ReadFile(pins[2],actual,2,out read,IntPtr.Zero)&&read==2&&actual[0]==65&&actual[1]==66);
    using(var hash=SHA256.Create())Require(QaEqualBytes(hash.ComputeHash(actual),expectedHash));Fresh();
   }
  }
  bool CloseOriginal(){
   if(!cleanupClock.IsRunning)cleanupClock.Start();
   if(pending){CancelIoEx(pipe,ioOverlapped);while(pending&&cleanupClock.ElapsedMilliseconds<15000){
    uint count;bool done=GetOverlappedResult(pipe,ioOverlapped,out count,false);int error=done?0:Marshal.GetLastWin32Error();
    if(done||error==995||error==109||error==232||error==234){pending=false;break;}if(error!=996)break;uint wait=WaitForSingleObject(ioEvent,25);if(wait!=0&&wait!=258)break;
   }}
   // 미완료 I/O는 static originalWorker가 유지한다. Main 반환 때 이 원 worker 프로세스 자체가 종료한다.
   if(pending){closeUnknown=true;return false;}
   try{ReleaseCompletedIo();}catch{closeUnknown=true;}
   for(int i=pins.Count-1;i>=0;i--)try{pins[i].Dispose();closeUnknown|=!pins[i].CloseAttempted||!pins[i].CloseSucceeded;}catch{closeUnknown=true;}
   try{if(pipe!=null){pipe.Dispose();closeUnknown|=!pipe.IsInvalid&&(!pipe.CloseAttempted||!pipe.CloseSucceeded);}}catch{closeUnknown=true;}
   return !closeUnknown;
  }
  uint InnerActiveCount(){
   Require(innerJob!=null&&!innerJob.IsInvalid&&!innerJob.IsClosed);IntPtr buffer=Marshal.AllocHGlobal(8+IntPtr.Size);
   try{uint returned;Require(QueryInformationJobObject(innerJob,3,buffer,(uint)(8+IntPtr.Size),out returned)&&returned>=8&&returned<=8+IntPtr.Size);int total=Marshal.ReadInt32(buffer),listed=Marshal.ReadInt32(buffer,4);Require(total>=0&&total<=1&&listed==total);if(total==1)Require(ownedWorker!=null&&Marshal.ReadIntPtr(buffer,8).ToInt64()==ownedWorker.Pid);return(uint)total;}finally{Marshal.FreeHGlobal(buffer);}
  }
  void PinOwnWorkerImage(SecurityIdentifier owner){
   Fresh();KernelHandle at=CreateFileW(@"\\?\D:\",ReadControl|ReadAttributes|Synchronize|0x20u,ShareRead|ShareWrite,IntPtr.Zero,3,BackupSemantics|OpenReparse,IntPtr.Zero);ownImagePins.Add(at);Read(at,@"D:\",true);RequireNtfs(at);string path=@"D:\";
   string[] names=QaFixedImageSpec.WorkerImage.Substring(3).Split('\\');for(int i=0;i<names.Length;i++){Fresh();path=Path.Combine(path,names[i]);at=Relative(at,names[i],i<names.Length-1,false,owner);ownImagePins.Add(at);Read(at,path,i<names.Length-1);if(path.StartsWith(DataRoot,StringComparison.Ordinal))Security(at,owner,true);}Fresh();
  }
  void CreateOwnedWorker(){
   Fresh();Require(guardianMode&&!workerAttempted&&ownedWorker==null&&innerJob==null);workerAttempted=true;
   SecurityIdentifier owner;using(var identity=WindowsIdentity.GetCurrent())owner=identity.User;Require(owner!=null);PinOwnWorkerImage(owner);
   innerJob=CreateJobObjectW(IntPtr.Zero,null);Require(innerJob!=null&&!innerJob.IsInvalid);uint flags;Require(GetHandleInformation(innerJob,out flags)&&flags==0);
   var limits=new ExtendedLimits{Basic=new BasicLimits{Flags=0x2000u|0x8u,ActiveProcesses=1}};uint length=(uint)Marshal.SizeOf(typeof(ExtendedLimits));Require(SetInformationJobObject(innerJob,9,ref limits,length));
   IntPtr check=Marshal.AllocHGlobal((int)length);try{uint returned;Require(QueryInformationJobObject(innerJob,9,check,length,out returned)&&returned==length);var observed=(ExtendedLimits)Marshal.PtrToStructure(check,typeof(ExtendedLimits));Require(observed.Basic.Flags==limits.Basic.Flags&&observed.Basic.ActiveProcesses==1);}finally{Marshal.FreeHGlobal(check);}Require(InnerActiveCount()==0);
   IntPtr attributes=IntPtr.Zero,jobValue=IntPtr.Zero,environment=IntPtr.Zero;bool initialized=false;
   try{
    UIntPtr size=UIntPtr.Zero;bool first=InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);int error=Marshal.GetLastWin32Error();Require(!first&&error==122&&size.ToUInt64()>0&&size.ToUInt64()<=1048576);
    attributes=Marshal.AllocHGlobal((int)size.ToUInt64());Require(InitializeProcThreadAttributeList(attributes,1,0,ref size));initialized=true;jobValue=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(jobValue,innerJob.DangerousGetHandle());Require(UpdateProcThreadAttribute(attributes,0,new UIntPtr(0x2000d),jobValue,new UIntPtr((uint)IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
    environment=Marshal.StringToHGlobalUni("DOTNET_EnableDiagnostics=0\0SystemRoot=C:\\Windows\0WINDIR=C:\\Windows\0\0");
    var startup=new StartupEx{Startup=new StartupInfo{Size=(uint)Marshal.SizeOf(typeof(StartupEx))},Attributes=attributes};NativeProcessInformation raw;DateTime requested=DateTime.UtcNow;Fresh();
    string arguments="\""+QaFixedImageSpec.WorkerImage+"\" PIN_WORKER "+runId+" "+sourceCommit+" "+issued.ToString("o",System.Globalization.CultureInfo.InvariantCulture)+" "+until.ToString("o",System.Globalization.CultureInfo.InvariantCulture)+" "+workerPipeId;
    bool created=CreateProcessW(QaFixedImageSpec.WorkerImage,new StringBuilder(arguments),IntPtr.Zero,IntPtr.Zero,false,0x4u|0x80000u|0x8000000u|0x400u,environment,QaFixedImageSpec.ArtifactRoot,ref startup,out raw);
    if(!created){unknownCreateOutput=raw.Process!=IntPtr.Zero||raw.Thread!=IntPtr.Zero;throw Denied();}
    ownedWorker=new ProcessInformation{Process=new KernelHandle(raw.Process),Thread=new KernelHandle(raw.Thread),Pid=raw.Pid};Require(!ownedWorker.Process.IsInvalid&&!ownedWorker.Thread.IsInvalid);
    uint processFlags,threadFlags;Require(GetHandleInformation(ownedWorker.Process,out processFlags)&&processFlags==0&&GetHandleInformation(ownedWorker.Thread,out threadFlags)&&threadFlags==0);
    Require(GetProcessId(ownedWorker.Process)==ownedWorker.Pid&&WaitForSingleObject(ownedWorker.Process,0)==258);bool member;Require(IsProcessInJob(ownedWorker.Process,innerJob,out member)&&member);OwnedRuntime.CheckOwner(ownedWorker.Process,owner);
    var image=new StringBuilder(8192);uint capacity=8192;Require(QueryFullProcessImageNameW(ownedWorker.Process,0,image,ref capacity)&&image.ToString()==QaFixedImageSpec.WorkerImage);FileTime begun,ended,kernel,user;Require(GetProcessTimes(ownedWorker.Process,out begun,out ended,out kernel,out user)&&begun.Ticks>=requested.ToFileTimeUtc()&&begun.Ticks<until.ToFileTimeUtc());ownedWorker.Created=begun.Ticks;Require(InnerActiveCount()==1);Fresh();
   }finally{if(initialized)DeleteProcThreadAttributeList(attributes);if(attributes!=IntPtr.Zero)Marshal.FreeHGlobal(attributes);if(jobValue!=IntPtr.Zero)Marshal.FreeHGlobal(jobValue);if(environment!=IntPtr.Zero)Marshal.FreeHGlobal(environment);}
  }
  bool CloseGuardianOwned(){
   if(!cleanupClock.IsRunning)cleanupClock.Start();bool unknown=unknownCreateOutput;
   if(ownedWorker!=null){
    try{
     uint wait=WaitForSingleObject(ownedWorker.Process,0);Require(wait==0||wait==258);
     if(wait==258){Require(TerminateProcess(ownedWorker.Process,0xa6710002u));long remaining=15000-cleanupClock.ElapsedMilliseconds;Require(remaining>0&&WaitForSingleObject(ownedWorker.Process,(uint)remaining)==0);}
     RecordWorkerExit();
    }catch{unknown=true;}
   }
   if(innerJob!=null&&!innerJob.IsInvalid){try{if(InnerActiveCount()!=0){Require(TerminateJobObject(innerJob,124));while(InnerActiveCount()!=0&&cleanupClock.ElapsedMilliseconds<15000)System.Threading.Thread.Sleep(25);Require(InnerActiveCount()==0);}}catch{unknown=true;}}
   // 살아 있는 원 W 또는 Job 잔여를 닫힘으로 꾸미지 않는다. G 자기 종료의 원 Job close도 실행 delta다.
   if(unknown){closeUnknown=true;return false;}
   if(ownedWorker!=null){try{ownedWorker.Thread.Dispose();ownedWorker.Process.Dispose();unknown|=!ownedWorker.Thread.CloseSucceeded||!ownedWorker.Process.CloseSucceeded;}catch{unknown=true;}}
   for(int i=ownImagePins.Count-1;i>=0;i--)try{ownImagePins[i].Dispose();unknown|=!ownImagePins[i].IsInvalid&&!ownImagePins[i].CloseSucceeded;}catch{unknown=true;}
   try{if(innerJob!=null){innerJob.Dispose();unknown|=!innerJob.IsInvalid&&!innerJob.CloseSucceeded;}}catch{unknown=true;}
   closeUnknown|=unknown;return !unknown;
  }
  void OpenOriginalPipe(){
   Fresh();pipe=CreateFileW(@"\\.\pipe\anvil-v3-qa-"+pipeId,0xc0000000u,0,IntPtr.Zero,3,0x40000000u|0x100000u|0x10000u,IntPtr.Zero);Require(pipe!=null&&!pipe.IsInvalid&&GetFileType(pipe)==3);uint flags;Require(GetHandleInformation(pipe,out flags)&&flags==0);uint mode=2;Require(SetNamedPipeHandleState(pipe,ref mode,IntPtr.Zero,IntPtr.Zero));
  }
  int RecordWorkerExit(){
   Require(Environment.CurrentManagedThreadId==ownerThread&&ownedWorker!=null&&WaitForSingleObject(ownedWorker.Process,0)==0);uint code;Require(GetExitCodeProcess(ownedWorker.Process,out code)&&(!observedWorkerExit.HasValue||observedWorkerExit.Value==code));observedWorkerExit=code;
   return code==81?81:code==82?82:code==83?83:84;
  }
  int DeadlineWorkerResult(){
   try{if(ownedWorker==null||WaitForSingleObject(ownedWorker.Process,0)!=0)return 83;int actual=RecordWorkerExit();return actual==82?83:actual;}catch{return 84;}
  }
  int RunGuardian(){
   int result=84;bool deadlineExpired=false,stopReceived=false;
   try{
    deadline=10000;OpenOriginalPipe();Io(QaFixedFrame(2,1,1,binding,new byte[0]));CreateOwnedWorker();byte[] created=new byte[28];
    Buffer.BlockCopy(BitConverter.GetBytes(ownedWorker.Process.DangerousGetHandle().ToInt64()),0,created,0,8);Buffer.BlockCopy(BitConverter.GetBytes(innerJob.DangerousGetHandle().ToInt64()),0,created,8,8);Buffer.BlockCopy(BitConverter.GetBytes(ownedWorker.Pid),0,created,16,4);Buffer.BlockCopy(BitConverter.GetBytes(ownedWorker.Created),0,created,20,8);
    Io(QaFixedFrame(2,2,2,binding,created));byte[] expected=new byte[36];Buffer.BlockCopy(BitConverter.GetBytes(3u),0,expected,0,4);using(var hash=SHA256.Create())Buffer.BlockCopy(hash.ComputeHash(created),0,expected,4,32);Require(QaEqualBytes(QaFixedPayload(Io(null),1,5,3,binding),expected));
    Require(WaitForSingleObject(ownedWorker.Process,0)==258&&ResumeThread(ownedWorker.Thread)==1);Io(QaFixedFrame(2,7,4,binding,BitConverter.GetBytes(ownedWorker.Pid)));
    deadline=Math.Min(45000,clock.ElapsedMilliseconds+10000);Require(QaFixedPayload(Io(null),1,8,5,binding).Length==0);Require(WaitForSingleObject(ownedWorker.Process,0)==258&&InnerActiveCount()==1);Io(QaFixedFrame(2,8,6,binding,new byte[0]));
    deadline=Math.Min(45000,clock.ElapsedMilliseconds+25000);Require(QaFixedPayload(Io(null),1,6,7,binding).Length==0);stopReceived=true;deadline=Math.Min(45000,clock.ElapsedMilliseconds+5000);
    while(WaitForSingleObject(ownedWorker.Process,0)==258){Fresh();System.Threading.Thread.Sleep(25);}result=RecordWorkerExit();Require(InnerActiveCount()==0);
   }catch(TimeoutException){deadlineExpired=true;result=DeadlineWorkerResult();}
   catch(InvalidOperationException){result=83;}catch{result=84;}
   finally{bool workerClosed=CloseGuardianOwned();bool pipeClosed=CloseOriginal();if((deadlineExpired||stopReceived)&&observedWorkerExit==81)result=81;if(observedWorkerExit==84||!workerClosed||!pipeClosed)result=84;}
   return result;
  }
  int Run(){
   if(guardianMode)return RunGuardian();
   int result=84;bool acknowledged=false;
   try{
    deadline=10000;OpenOriginalPipe();
    Io(QaFixedFrame(3,1,1,binding,new byte[0]));byte[] staged=QaFixedPayload(Io(null),1,3,2,binding);CaptureOriginalPins(staged);
    byte[] ack=new byte[36];Buffer.BlockCopy(BitConverter.GetBytes(3u),0,ack,0,4);using(var hash=SHA256.Create())Buffer.BlockCopy(hash.ComputeHash(staged),0,ack,4,32);
    Io(QaFixedFrame(3,4,3,binding,ack));acknowledged=true;deadline=clock.ElapsedMilliseconds+25000;
    Require(QaFixedPayload(Io(null),1,6,4,binding).Length==0);result=82;
   }catch(TimeoutException){result=acknowledged?81:83;}
   catch(InvalidOperationException){result=83;}
   catch{result=84;}
   finally{if(!CloseOriginal())result=84;}
   return result;
  }
 }
 internal static int RunFixedPinWorker(string run,string commit,DateTime issued,DateTime until,string pipeId){return QaFixedPinWorker.RunOnce(run,commit,issued,until,pipeId);}
 internal static int RunFixedGuardian(string run,string commit,DateTime issued,DateTime until,string pipeId,string workerPipeId){return QaFixedPinWorker.RunOnce(run,commit,issued,until,pipeId,workerPipeId);}
 internal static void RequireStandaloneQaEntry(){
  Require(QaAdapterConnected);
  System.Reflection.Assembly own=typeof(DevelopmentRecoveryQaHost).Assembly,entry=System.Reflection.Assembly.GetEntryAssembly();
  Require(Object.ReferenceEquals(own,entry)&&entry.EntryPoint!=null&&entry.EntryPoint.DeclaringType==typeof(DevelopmentRecoveryQaHost)&&entry.EntryPoint.Name=="Main");
 }
 // 미구현 OS 계약을 가능한 것으로 반환하지 않는다. 기존 provider Job 소스는 수정·등록하지 않는다.
 internal static string[] MissingLifetimeEvidence(){return new[]{"ATOMIC_ORIGINAL_PROCESS_FACTORY_OS_VALIDATION","EXACT_IMAGE_OWNER_BINDING_OS_VALIDATION","SELECTED_PIN_CHILD_INHERITANCE_OS_VALIDATION","GUARDIAN_LOSS_OS_QA","OWNED_JOB_EXIT_AND_CLEANUP_OS_VALIDATION","BOOTSTRAP_EXCEPTION_ACCEPTED","EXACT_RUNTIME_FILE_MANIFEST","PIN_CAPACITY_AND_STARTUP_TIME","EXTERNAL_APPROVED_INVOCATION_LIFETIME_ADAPTER"};}
}

// 같은 assembly의 QA host만 외부 PS에 연결한다. production 경로·권한·외부 lease는 노출하지 않는다.
public sealed class DevelopmentRecoveryQaHost {
 readonly DevelopmentRecoveryPathGuard.QaOwnedRunHost owned;
 DevelopmentRecoveryQaHost(DevelopmentRecoveryPathGuard.QaOwnedRunHost host){owned=host;}
 public static DevelopmentRecoveryQaHost Create(string selected,string runId,string commit,DateTime issued,DateTime until){
  return new DevelopmentRecoveryQaHost(DevelopmentRecoveryPathGuard.QaOwnedRunHost.Create(selected,runId,commit,issued,until));
 }
 public string[][] Execute(){return owned.Execute();}
 public string[][] Cleanup(){return owned.Cleanup();}
 // 별도 exe로 검증할 때의 고정 진입이다. DLL/PS caller는 실제 entry assembly 대조에서 거절한다.
 // 이 메서드는 현재 /target:library 컴파일 제안에 exe 생성·실행 권한을 추가하지 않는다.
 public static int Main(string[] args){
  DevelopmentRecoveryQaHost host=null;string[][] report=null;bool unconfirmed=false;
  DevelopmentRecoveryPathGuard.QaStandalonePinRun original=null;
  bool controllerRequested=args!=null&&args.Length>0&&args[0]=="CHILD_PIN_LIFETIME";
  try{
   DevelopmentRecoveryPathGuard.RequireStandaloneQaEntry();
   bool pinWorker=args!=null&&args.Length==6&&args[0]=="PIN_WORKER",guardian=args!=null&&args.Length==7&&args[0]=="GUARDIAN";
   bool reportController=controllerRequested&&args.Length==8;
   if(args==null||args.Length!=5&&!pinWorker&&!guardian&&!reportController||controllerRequested&&!reportController||!System.Text.RegularExpressions.Regex.IsMatch(args[1]??"",@"\Ar1-[a-z0-9][a-z0-9-]{0,47}\z")||!System.Text.RegularExpressions.Regex.IsMatch(args[2]??"",@"\A[a-f0-9]{40}\z"))throw new InvalidOperationException();
   DateTime issued,until;
   if(!DateTime.TryParseExact(args[3],"o",System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.RoundtripKind,out issued)||
    !DateTime.TryParseExact(args[4],"o",System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.RoundtripKind,out until)||
    issued.Kind!=DateTimeKind.Utc||until.Kind!=DateTimeKind.Utc||until<=issued||(until-issued).TotalMinutes>30||DateTime.UtcNow<issued||DateTime.UtcNow>=until)throw new InvalidOperationException();
   if(pinWorker)return DevelopmentRecoveryPathGuard.RunFixedPinWorker(args[1],args[2],issued,until,args[5]);
   if(guardian)return DevelopmentRecoveryPathGuard.RunFixedGuardian(args[1],args[2],issued,until,args[5],args[6]);
   if(args[0]=="CHILD_PIN_LIFETIME"){
    original=DevelopmentRecoveryPathGuard.QaStandalonePinRun.Begin(args[1],args[2],issued,until,args[5],args[6],args[7]);
    host=new DevelopmentRecoveryQaHost(DevelopmentRecoveryPathGuard.QaOwnedRunHost.CreateForStandalonePinRun(original));
   }else host=Create(args[0],args[1],args[2],issued,until);
   host.Execute();
  }catch{unconfirmed=true;}
  finally{
   if(host!=null)try{report=host.Cleanup();}catch{unconfirmed=true;}
   if(original!=null&&host!=null&&report!=null)try{original.RetainFinalReport(host.owned,report);}catch{unconfirmed=true;}
  }
  // C의 원 9행은 원 run의 pending producer가 보유한다. console/exit-code 요약은 수집 대체물이 아니다.
  // 수집·ACK는 private 보고 채널의 별도 사실이다. 외부 exact trust 미연결과 exit2는 완료 증거가 아니다.
  if(controllerRequested)return 2;
  Console.WriteLine(unconfirmed?"QA_STANDALONE_HOST_UNCONFIRMED":"QA_STANDALONE_HOST_NOT_OS_VALIDATED");
  if(report!=null)foreach(string[] row in report)Console.WriteLine(String.Join("|",row));
  Console.WriteLine("QA_STANDALONE_HOST_NOT_ACCEPTANCE");return 2;
 }
}

// CHILD_PIN_LIFETIME 전용 source facade. PID/handle/Job/authority bool을 받지 않는다.
public sealed class DevelopmentRecoveryQaStandaloneLauncher {
 readonly DevelopmentRecoveryPathGuard.QaStandaloneLauncher owned;
 DevelopmentRecoveryQaStandaloneLauncher(DevelopmentRecoveryPathGuard.QaStandaloneLauncher source){owned=source;}
 public static DevelopmentRecoveryQaStandaloneLauncher Create(string runId,string commit,DateTime issued,DateTime until,string expectedControllerSha256){
  return new DevelopmentRecoveryQaStandaloneLauncher(DevelopmentRecoveryPathGuard.QaStandaloneLauncher.Create(runId,commit,issued,until,expectedControllerSha256));
 }
 public string[] Execute(){return owned.Execute();}
 public string[] Cleanup(){return owned.Cleanup();}
}
