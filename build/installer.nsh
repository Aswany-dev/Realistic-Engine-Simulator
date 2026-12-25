; Custom NSIS installer macros for Realistic Engine Simulator
; Guarantees user settings, presets, and engine customizations in %APPDATA% are preserved on upgrade/uninstall.

!macro customInstall
  ; Preserve existing user data directory permissions and stamp last install source marker
  CreateDirectory "$APPDATA\Realistic Engine Simulator"
!macroend

!macro customUnInstall
  ; Intentionally do NOT remove $APPDATA\Realistic Engine Simulator so saved tunes & settings survive reinstalls/upgrades
!macroend
