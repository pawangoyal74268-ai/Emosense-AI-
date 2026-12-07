Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Speech\Voices\Tokens\*" | Select-Object -Property @{Name="VoiceName";Expression={$_."(default)"}}, PSChildName
Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\*" | Select-Object -Property @{Name="VoiceName";Expression={$_."(default)"}}, PSChildName
