export interface InputCallbacks {
  onShiftUp: () => void;
  onShiftDown: () => void;
  onToggleIgnition: () => void;
  onColdStart?: () => void;
  onToggleAutoTrans: () => void;
  onToggleTractionControl: () => void;
  onToggleAutoDrive: () => void;
  onQuitStop: () => void;
  onUserGesture?: () => void;
}

export class InputController {
  private throttleHeld = false;
  private brakeHeld = false;
  private revBlipHeld = false;
  private guiThrottle = 0;
  private guiBrake = 0;
  private guiBlip = false;

  private readonly callbacks: InputCallbacks;
  private attached = false;

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (this.isEditableTarget(event.target)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const key = event.key.toLowerCase();
    if (
      key === 'w' ||
      key === 'arrowup' ||
      key === 's' ||
      key === 'arrowdown' ||
      key === ' '
    ) {
      event.preventDefault();
    }

    this.callbacks.onUserGesture?.();

    switch (key) {
      case 'w':
      case 'arrowup':
        this.throttleHeld = true;
        break;
      case 's':
      case 'arrowdown':
        this.brakeHeld = true;
        break;
      case ' ':
        this.revBlipHeld = true;
        break;
      case 'x':
        if (!event.repeat) this.callbacks.onShiftUp();
        break;
      case 'z':
        if (!event.repeat) this.callbacks.onShiftDown();
        break;
      case 'e':
        if (!event.repeat) this.callbacks.onToggleIgnition();
        break;
      case 'c':
        if (!event.repeat) this.callbacks.onColdStart?.();
        break;
      case 'g':
        if (!event.repeat) this.callbacks.onToggleAutoTrans();
        break;
      case 't':
        if (!event.repeat) this.callbacks.onToggleTractionControl();
        break;
      case 'a':
        if (!event.repeat) this.callbacks.onToggleAutoDrive();
        break;
      case 'q':
        if (!event.repeat) this.callbacks.onQuitStop();
        break;
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    const key = event.key.toLowerCase();
    switch (key) {
      case 'w':
      case 'arrowup':
        this.throttleHeld = false;
        break;
      case 's':
      case 'arrowdown':
        this.brakeHeld = false;
        break;
      case ' ':
        this.revBlipHeld = false;
        break;
    }
  };

  private readonly handleBlur = (): void => {
    this.throttleHeld = false;
    this.brakeHeld = false;
    this.revBlipHeld = false;
    this.guiThrottle = 0;
    this.guiBrake = 0;
    this.guiBlip = false;
  };

  attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.attached = true;
  }

  detach(): void {
    if (!this.attached || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.attached = false;
  }

  setGuiThrottle(val: number): void {
    this.guiThrottle = Math.max(0, Math.min(1, val));
  }

  setGuiBrake(val: number): void {
    this.guiBrake = Math.max(0, Math.min(1, val));
  }

  setGuiRevBlip(active: boolean): void {
    this.guiBlip = active;
  }

  getInputs(): { throttle: number; brake: number; revBlip: boolean } {
    return {
      throttle: this.throttleHeld ? 1.0 : this.guiThrottle,
      brake: this.brakeHeld ? 1.0 : this.guiBrake,
      revBlip: this.revBlipHeld || this.guiBlip,
    };
  }
}
