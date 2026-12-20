using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;

internal static class WindowsWorker {
    [StructLayout(LayoutKind.Sequential)]
    struct Capabilities { public IntPtr sid, capabilities; public uint count, reserved; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct Startup {
        public int size;
        public string reserved, desktop, title;
        public int x,y,width,height,columns,rows,fill,flags;
        public short show, reservedSize;
        public IntPtr reservedBytes, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct StartupEx { public Startup startup; public IntPtr attributes; }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo { public IntPtr process, thread; public uint pid, tid; }
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits {
        public long processTime, jobTime;
        public uint flags;
        public UIntPtr minWorkingSet, maxWorkingSet;
        public uint active;
        public UIntPtr affinity;
        public uint priority, scheduling;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct JobLimits {
        public BasicLimits basic;
        public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes;
        public UIntPtr processMemory,jobMemory,peakProcess,peakJob;
    }
    [DllImport("userenv.dll",CharSet=CharSet.Unicode)]
    static extern int CreateAppContainerProfile(string name,string display,string description,IntPtr caps,uint count,out IntPtr sid);
    [DllImport("userenv.dll",CharSet=CharSet.Unicode)]
    static extern int DeleteAppContainerProfile(string name);
    [DllImport("advapi32.dll")] static extern IntPtr FreeSid(IntPtr sid);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport("kernel32.dll",SetLastError=true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)]
    static extern bool CreateProcess(string exe,StringBuilder line,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref StartupEx startup,out ProcessInfo process);
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,string name);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int kind,ref JobLimits limit,uint size);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr process,uint status);
    [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint timeout);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int number);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool DuplicateHandle(IntPtr source,IntPtr handle,IntPtr target,out IntPtr duplicate,uint access,bool inherit,uint options);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    static void Check(bool ok) { if(!ok)throw new Win32Exception(Marshal.GetLastWin32Error()); }
    static string Quote(string arg) {
        // Match CommandLineToArgvW for quotes and trailing backslashes.
        var quoted=new StringBuilder("\"");
        int slashes=0;
        foreach(char c in arg) {
            if(c=='\\') { slashes++;continue; }
            quoted.Append('\\',c=='"'?2*slashes+1:slashes);
            quoted.Append(c);
            slashes=0;
        }
        return quoted.Append('\\',2*slashes).Append('"').ToString();
    }
    static IntPtr DuplicateStd(int number) {
        IntPtr process=GetCurrentProcess(), result;
        Check(DuplicateHandle(process,GetStdHandle(number),process,out result,0,true,2));
        return result;
    }
    static int Main(string[] args) {
        IntPtr sid=IntPtr.Zero, list=IntPtr.Zero, caps=IntPtr.Zero, job=IntPtr.Zero, handles=IntPtr.Zero, environment=IntPtr.Zero;
        IntPtr input=IntPtr.Zero, output=IntPtr.Zero, error=IntPtr.Zero;
        var proc=new ProcessInfo();
        bool initialized=false, profile=false; string stage="profile";
        var name="Deskwork.Worker."+Path.GetFileName(Path.GetFullPath(args[0]));
        try {
            if(args.Length<2)throw new ArgumentException("Expected a staging folder and runtime.");
            if(args[1]=="--cleanup") {
                DeleteAppContainerProfile(name);
                return 0;
            }
            var cwd=Path.GetFullPath(args[0]);
            var exe=Path.GetFullPath(Path.Combine(cwd,args[1]));
            if(!exe.StartsWith(cwd+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Runtime must be staged.");
            int hr=CreateAppContainerProfile(name,"Deskwork worker","Offline worker",IntPtr.Zero,0,out sid);
            if(hr<0)Marshal.ThrowExceptionForHR(hr);
            profile=true;
            stage="acl"; var rights=new FileSystemAccessRule(new SecurityIdentifier(sid),FileSystemRights.ReadAndExecute,
                InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow);
            var acl=Directory.GetAccessControl(cwd);
            acl.AddAccessRule(rights);
            Directory.SetAccessControl(cwd,acl);

            stage="job"; job=CreateJobObject(IntPtr.Zero,null);
            Check(job!=IntPtr.Zero);
            var limit=new JobLimits();
            // Kill on job close, cap process count at one and memory at 512 MiB.
            limit.basic.flags=0x2000|0x8|0x100;
            limit.basic.active=1;
            limit.processMemory=new UIntPtr(512u*1024u*1024u);
            Check(SetInformationJobObject(job,9,ref limit,(uint)Marshal.SizeOf(typeof(JobLimits))));

            stage="attributes"; IntPtr size=IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref size);
            list=Marshal.AllocHGlobal(size);
            Check(InitializeProcThreadAttributeList(list,2,0,ref size));
            initialized=true;
            caps=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(Capabilities)));
            Marshal.StructureToPtr(new Capabilities {sid=sid},caps,false);
            Check(UpdateProcThreadAttribute(list,0,new IntPtr(0x20009),caps,new IntPtr(Marshal.SizeOf(typeof(Capabilities))),IntPtr.Zero,IntPtr.Zero));
            stage="stdio"; input=DuplicateStd(-10);
            output=DuplicateStd(-11);
            error=DuplicateStd(-12);
            handles=Marshal.AllocHGlobal(IntPtr.Size*3);
            Marshal.WriteIntPtr(handles,0,input);
            Marshal.WriteIntPtr(handles,IntPtr.Size,output);
            Marshal.WriteIntPtr(handles,IntPtr.Size*2,error);
            Check(UpdateProcThreadAttribute(list,0,new IntPtr(0x20002),handles,new IntPtr(IntPtr.Size*3),IntPtr.Zero,IntPtr.Zero));

            var start=new StartupEx {attributes=list,startup=new Startup {
                size=Marshal.SizeOf(typeof(StartupEx)),flags=0x100,input=input,output=output,error=error
            }};
            var line=new StringBuilder(Quote(exe));
            for(int i=2;i<args.Length;i++)line.Append(' ').Append(Quote(args[i]));
            var local=Environment.GetEnvironmentVariable("LOCALAPPDATA");
            var profilePath=Environment.GetEnvironmentVariable("USERPROFILE");
            var windows=Environment.GetEnvironmentVariable("SystemRoot");
            environment=Marshal.StringToHGlobalUni("LOCALAPPDATA="+local+"\0SystemRoot="+windows+
                "\0USERPROFILE="+profilePath+"\0WINDIR="+windows+"\0\0");
            stage="launch"; Check(CreateProcess(exe,line,IntPtr.Zero,IntPtr.Zero,true,0x08080404,environment,cwd,ref start,out proc));
            stage="assign"; Check(AssignProcessToJobObject(job,proc.process));
            Check(ResumeThread(proc.thread)!=uint.MaxValue);
            if(WaitForSingleObject(proc.process,60000)!=0)throw new TimeoutException("Worker timed out");
            uint code;
            Check(GetExitCodeProcess(proc.process,out code));
            return (int)code;
        } catch(Exception exception) {
            Console.Error.WriteLine(stage+": "+exception.Message);
            return 125;
        } finally {
            if(proc.process!=IntPtr.Zero) {
                TerminateProcess(proc.process,125);
                CloseHandle(proc.thread);
                CloseHandle(proc.process);
            }
            foreach(var handle in new[]{job,input,output,error})if(handle!=IntPtr.Zero)CloseHandle(handle);
            if(initialized)DeleteProcThreadAttributeList(list);
            foreach(var buffer in new[]{list,caps,handles,environment})if(buffer!=IntPtr.Zero)Marshal.FreeHGlobal(buffer);
            if(sid!=IntPtr.Zero)FreeSid(sid);
            if(profile)DeleteAppContainerProfile(name);
        }
    }
}
