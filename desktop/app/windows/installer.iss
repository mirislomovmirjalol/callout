; Inno Setup script for Callout. Per-user install, no admin rights.
; Build: iscc desktop\app\windows\installer.iss   (after cargo build --release -p callout)
; Output: desktop\dist\Callout-Setup-<version>.exe  (pass /DAppVersion=x.y.z to override)

#define AppName "Callout"
#ifndef AppVersion
  #define AppVersion "0.5.0"
#endif
#define AppExe "callout.exe"

[Setup]
AppId={{6E2B9B5A-3C1F-4F77-9B0C-CA11047A5C01}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Callout
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\{#AppExe}
SetupIconFile=..\assets\icon\callout.ico
OutputDir=..\..\dist
OutputBaseFilename=Callout-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked
Name: "autostart"; Description: "Start Callout when I sign in"; Flags: unchecked

[Files]
Source: "..\..\target\release\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Registry]
; callout:// links, per user. The app also re-registers this on every start, so moving the folder heals itself.
Root: HKCU; Subkey: "Software\Classes\callout"; ValueType: string; ValueData: "URL:Callout"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\callout"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\callout\DefaultIcon"; ValueType: string; ValueData: """{app}\{#AppExe}"",0"
Root: HKCU; Subkey: "Software\Classes\callout\shell\open\command"; ValueType: string; ValueData: """{app}\{#AppExe}"" ""%1"""
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "Callout"; ValueData: """{app}\{#AppExe}"""; Tasks: autostart; Flags: uninsdeletevalue

[Run]
Filename: "{app}\{#AppExe}"; Description: "Start Callout"; Flags: nowait postinstall skipifsilent
