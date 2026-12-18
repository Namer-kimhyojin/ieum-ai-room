' 작업 스케줄러에서 창을 띄우지 않고 dots-poll.ps1을 실행합니다.
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & here & "\dots-poll.ps1""", 0, True
