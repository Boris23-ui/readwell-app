Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

desktopDir = fso.GetParentFolderName(WScript.ScriptFullName)
ps1Path = fso.BuildPath(desktopDir, "launch-readwell.ps1")

cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1Path & """"
shell.Run cmd, 0, False
