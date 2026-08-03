$text = [IO.File]::ReadAllText('azure-deploy.ps1', [Text.Encoding]::UTF8)
[IO.File]::WriteAllText('azure-deploy.ps1', $text, [Text.Encoding]::UTF8)
