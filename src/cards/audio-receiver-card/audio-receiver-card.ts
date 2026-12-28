import { LitElement, css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { HassEntity, HomeAssistant, LovelaceCardConfig } from "../../shared/types";
import { registerCustomCard } from "../../shared/register";
import { t, type TextKey } from "./translations";
import "./audio-receiver-card-editor";

export const AUDIO_RECEIVER_CARD_NAME = "senorfungi-audio-receiver-card";

export interface AudioReceiverCardConfig extends LovelaceCardConfig {
  online_entity: string;
  name?: string;
  playing_entity?: string;
  title_entity?: string;
  artist_entity?: string;
  volume_entity?: string;
  /** Wi-Fi signal in dBm or %, for receivers on Wi-Fi. */
  signal_entity?: string;
  power_entity?: string;
  /** Button that shuts the receiver down. Its last press marks "Shutting down". */
  shutdown_entity?: string;
  /** Ask before turning the power off. Default: true */
  confirm_power_off?: boolean;
  /** Binary sensors that show a red status when they report a problem. */
  problem_entities?: string[];
  /** The same in orange. */
  warning_entities?: string[];
}

const NO_VALUE = ["unavailable", "unknown", ""];
/** For these device classes "off" is the problem, for all others "on". */
const OFF_IS_PROBLEM = ["running", "connectivity", "power", "plug"];
/** How long to show a chosen volume while waiting for the entity to follow. */
const VOLUME_HOLD_MS = 6000;
/** How long after the press a receiver counts as shutting down at most. */
const SHUTDOWN_MAX_MS = 120_000;
/** Text that doesn't fit scrolls to its end and back, with a pause on both sides. */
const SCROLL_PX_PER_S = 30;
const SCROLL_PAUSE_MS = 2000;
/** Lowest signal for 2, 3 and 4 bars. Anything weaker is 1 bar. */
const SIGNAL_LEVELS_DBM = [-75, -67, -55];
const SIGNAL_LEVELS_PERCENT = [25, 50, 75];

registerCustomCard({
  type: AUDIO_RECEIVER_CARD_NAME,
  name: "SenorFungi Audio receiver",
  description: "What an audio receiver is playing, its volume, power and status.",
});

@customElement(AUDIO_RECEIVER_CARD_NAME)
export class AudioReceiverCard extends LitElement {
  @property({ attribute: false }) public hass?: HomeAssistant;
  @state() private _config?: AudioReceiverCardConfig;
  /** Volume chosen on the slider, until the entity reports a new value. */
  @state() private _chosenVolume?: number;
  @state() private _dragging = false;
  private _volumeTimer?: number;
  private _volumeBefore?: string;
  private _shutdownTimer?: number;
  private _scroll?: Animation;
  /** Text and distance of the running scroll, so that updates don't restart it. */
  private _scrollKey = "";
  private _observedLine?: Element;
  private _lineObserver = new ResizeObserver(() => this._updateScroll());

  public static getConfigElement() {
    return document.createElement(`${AUDIO_RECEIVER_CARD_NAME}-editor`);
  }

  public static getStubConfig(hass: HomeAssistant): Partial<AudioReceiverCardConfig> {
    const online_entity =
      Object.values(hass.states).find(
        (s) =>
          s.entity_id.startsWith("binary_sensor.") && s.attributes.device_class === "connectivity",
      )?.entity_id ?? "";
    return { online_entity };
  }

  public setConfig(config: AudioReceiverCardConfig): void {
    if (!config.online_entity) {
      throw new Error("Please set online_entity");
    }
    this._config = config;
  }

  public getCardSize(): number {
    return 2;
  }

  public getGridOptions() {
    return { columns: 12, rows: 2, min_columns: 6, min_rows: 2 };
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this.requestUpdate();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._lineObserver.disconnect();
    this._stopScroll();
    this._observedLine = undefined;
    this._releaseVolume();
    window.clearTimeout(this._shutdownTimer);
  }

  protected willUpdate(): void {
    // The entity followed the slider: show its value again.
    if (
      this._chosenVolume !== undefined &&
      !this._dragging &&
      this._state(this._config?.volume_entity)?.state !== this._volumeBefore
    ) {
      this._releaseVolume();
    }
  }

  protected updated(): void {
    const line = this.renderRoot.querySelector(".secondary") ?? undefined;
    if (line !== this._observedLine) {
      this._lineObserver.disconnect();
      this._stopScroll();
      if (line) this._lineObserver.observe(line);
      this._observedLine = line;
    }
    this._updateScroll();
  }

  protected render() {
    if (!this._config || !this.hass) return nothing;
    const onlineState = this._state(this._config.online_entity);
    if (!onlineState) {
      return html`<ha-card class="not-found"
        >${this._t("not_found")} ${this._config.online_entity}</ha-card
      >`;
    }
    const online = onlineState.state === "on";
    const shuttingDown = this._isShuttingDown(onlineState);
    const playing =
      online && !shuttingDown && this._state(this._config.playing_entity)?.state === "on";
    const name = this._config.name || onlineState.attributes.friendly_name || onlineState.entity_id;

    return html`
      <ha-card>
        <div class="row">
          ${this._renderPower(shuttingDown)}
          <div class="info">
            <span class="primary">${name}</span>
            <div class="secondary">
              <span
                >${shuttingDown ? this._t("shutting_down") : this._secondary(online, playing)}</span
              >
            </div>
          </div>
          ${online && !shuttingDown ? this._renderSignal() : nothing}
          ${this._renderIcon(
            online ? "mdi:lan-connect" : "mdi:lan-disconnect",
            online ? "blue" : "disabled",
            this._t(online ? "connected" : "not_connected"),
            this._config.online_entity,
          )}
          ${online && !shuttingDown ? this._renderStatus() : nothing}
        </div>
        ${playing ? this._renderVolume() : nothing}
      </ha-card>
    `;
  }

  private _secondary(online: boolean, playing: boolean): string {
    if (!online) {
      const power = this._state(this._config!.power_entity);
      return this._t(power?.state === "off" ? "off" : "not_connected");
    }
    if (!playing) return this._t(this._config!.playing_entity ? "ready" : "connected");
    const parts = [this._config!.title_entity, this._config!.artist_entity]
      .map((id) => this._state(id)?.state)
      .filter((value): value is string => value !== undefined && !NO_VALUE.includes(value));
    return parts.length ? parts.join(" · ") : this._t("playing");
  }

  /**
   * True from the press of the shutdown button until the power goes off or the
   * receiver is back, at most SHUTDOWN_MAX_MS.
   */
  private _isShuttingDown(onlineState: HassEntity): boolean {
    window.clearTimeout(this._shutdownTimer);
    const pressed = Date.parse(this._state(this._config!.shutdown_entity)?.state ?? "");
    if (Number.isNaN(pressed)) return false;
    const left = pressed + SHUTDOWN_MAX_MS - Date.now();
    if (left <= 0) return false;
    const power = this._state(this._config!.power_entity);
    if (power && (power.state !== "on" || Date.parse(power.last_changed) > pressed)) return false;
    if (onlineState.state === "on" && Date.parse(onlineState.last_changed) > pressed) return false;
    this._shutdownTimer = window.setTimeout(() => this.requestUpdate(), left + 100);
    return true;
  }

  private _renderPower(shuttingDown: boolean) {
    const id = this._config!.power_entity;
    if (!id) return nothing;
    const power = this._state(id);
    const available = power !== undefined && !NO_VALUE.includes(power.state);
    const on = power?.state === "on";
    const label = this._t(
      shuttingDown
        ? "shutting_down"
        : !available
          ? "power_unavailable"
          : on
            ? "turn_off"
            : "turn_on",
    );
    return html`
      <button
        class="shape ${shuttingDown ? "orange busy" : on ? "green" : "disabled"}"
        ?disabled=${!available || shuttingDown}
        title=${label}
        aria-label=${label}
        @click=${this._togglePower}
      >
        <ha-icon icon=${available ? "mdi:power" : "mdi:power-plug-off"}></ha-icon>
      </button>
    `;
  }

  private _renderSignal() {
    const signal = this._state(this._config!.signal_entity);
    if (!signal || NO_VALUE.includes(signal.state)) return nothing;
    const value = Number(signal.state);
    if (!Number.isFinite(value)) return nothing;
    const unit = signal.attributes.unit_of_measurement ?? "dBm";
    const levels = unit === "%" ? SIGNAL_LEVELS_PERCENT : SIGNAL_LEVELS_DBM;
    const bars = 1 + levels.filter((level) => value >= level).length;
    const label = `${this._t("signal")}: ${signal.state} ${unit}`;
    return html`
      <button
        class="signal ${bars === 1 ? "orange" : "blue"}"
        title=${label}
        aria-label=${label}
        @click=${() => this._moreInfo(signal.entity_id)}
      >
        ${[1, 2, 3, 4].map((bar) => html`<span class=${bar <= bars ? "lit" : ""}></span>`)}
      </button>
    `;
  }

  private _renderStatus() {
    const problems = this._config!.problem_entities ?? [];
    const warnings = this._config!.warning_entities ?? [];
    if (!problems.length && !warnings.length) return nothing;
    const problem = problems.find((id) => this._hasProblem(id));
    const active = problem ?? warnings.find((id) => this._hasProblem(id));
    if (!active) {
      return this._renderIcon(
        "mdi:check",
        "green",
        this._t("status_ok"),
        problems[0] ?? warnings[0],
      );
    }
    return this._renderIcon(
      problem ? "mdi:alert-circle" : "mdi:alert",
      problem ? "red" : "orange",
      this._state(active)?.attributes.friendly_name ?? active,
      active,
    );
  }

  private _renderIcon(icon: string, color: string, label: string, entityId: string) {
    return html`
      <button
        class="shape ${color}"
        title=${label}
        aria-label=${label}
        @click=${() => this._moreInfo(entityId)}
      >
        <ha-icon icon=${icon}></ha-icon>
      </button>
    `;
  }

  private _renderVolume() {
    const volume = this._state(this._config!.volume_entity);
    const reported = Number(volume?.state);
    if (!volume || NO_VALUE.includes(volume.state) || !Number.isFinite(reported)) return nothing;
    const { min, max } = this._volumeRange(volume);
    const value = this._chosenVolume ?? reported;
    const share = Math.min(1, Math.max(0, (value - min) / (max - min)));
    const settable = !volume.entity_id.startsWith("sensor.");
    // Drawn twice: the copy on the filled part is white and gets clipped with it.
    const label = html`<div class="value">
      <ha-icon icon="mdi:volume-high"></ha-icon><span>${`${Math.round(share * 100)} %`}</span>
    </div>`;
    return html`
      <div
        class="slider ${settable ? "" : "readonly"} ${this._dragging ? "dragging" : ""}"
        role=${settable ? "slider" : "meter"}
        tabindex=${settable ? 0 : -1}
        aria-label=${this._t("volume")}
        aria-valuemin=${min}
        aria-valuemax=${max}
        aria-valuenow=${value}
        style="--share: ${share}"
        @pointerdown=${settable ? this._dragStart : nothing}
        @pointermove=${settable ? this._dragMove : nothing}
        @pointerup=${settable ? this._dragEnd : nothing}
        @pointercancel=${settable ? this._dragCancel : nothing}
        @keydown=${settable ? this._volumeKey : nothing}
      >
        ${label}
        <div class="active">${label}</div>
      </div>
    `;
  }

  // --- Scrolling text -------------------------------------------------------

  private _updateScroll(): void {
    const line = this._observedLine as HTMLElement | undefined;
    const text = line?.querySelector("span");
    if (!line || !text) return;
    const distance = line.clientWidth ? text.offsetWidth - line.clientWidth : 0;
    if (distance <= 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this._stopScroll();
      return;
    }
    const key = `${distance} ${text.textContent}`;
    if (key === this._scrollKey) return;
    this._stopScroll();
    this._scrollKey = key;
    line.classList.add("scrolling");
    const duration = 2 * SCROLL_PAUSE_MS + (distance / SCROLL_PX_PER_S) * 1000;
    const pause = SCROLL_PAUSE_MS / duration;
    const start = "translateX(0)";
    const end = `translateX(${-distance}px)`;
    this._scroll = text.animate(
      [
        { transform: start, offset: 0 },
        { transform: start, offset: pause },
        { transform: end, offset: 1 - pause },
        { transform: end, offset: 1 },
      ],
      { duration, iterations: Infinity, direction: "alternate" },
    );
  }

  private _stopScroll(): void {
    this._scroll?.cancel();
    this._scroll = undefined;
    this._scrollKey = "";
    this._observedLine?.classList.remove("scrolling");
  }

  // --- Volume ---------------------------------------------------------------

  private _volumeRange(volume?: HassEntity) {
    const min = Number(volume?.attributes.min ?? 0);
    const max = Number(volume?.attributes.max ?? 100);
    const step = Number(volume?.attributes.step ?? 1) || 1;
    return { min, max: max > min ? max : min + 100, step };
  }

  private _volumeAt(ev: PointerEvent): number {
    const { min, max, step } = this._volumeRange(this._state(this._config!.volume_entity));
    const box = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width));
    return this._toStep(min + share * (max - min), min, max, step);
  }

  private _toStep(value: number, min: number, max: number, step: number): number {
    const stepped = min + Math.round((value - min) / step) * step;
    return Number(Math.min(max, Math.max(min, stepped)).toFixed(4));
  }

  private _dragStart(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    window.clearTimeout(this._volumeTimer);
    this._dragging = true;
    this._chosenVolume = this._volumeAt(ev);
  }

  private _dragMove(ev: PointerEvent): void {
    if (this._dragging) this._chosenVolume = this._volumeAt(ev);
  }

  private _dragEnd(ev: PointerEvent): void {
    if (!this._dragging) return;
    this._dragging = false;
    this._setVolume(this._volumeAt(ev));
  }

  /** The browser took over the gesture (scrolling): change nothing. */
  private _dragCancel(): void {
    this._releaseVolume();
  }

  private _volumeKey(ev: KeyboardEvent): void {
    const volume = this._state(this._config!.volume_entity);
    const { min, max, step } = this._volumeRange(volume);
    const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[ev.key];
    if (!direction || !volume) return;
    ev.preventDefault();
    const current = this._chosenVolume ?? Number(volume.state);
    const change = direction * Math.max(step, (max - min) / 50);
    this._setVolume(this._toStep(current + change, min, max, step));
  }

  private _setVolume(value: number): void {
    const volume = this._state(this._config!.volume_entity);
    if (!volume) return;
    this._volumeBefore = volume.state;
    this._chosenVolume = value;
    window.clearTimeout(this._volumeTimer);
    this._volumeTimer = window.setTimeout(() => this._releaseVolume(), VOLUME_HOLD_MS);
    this.hass!.callService(volume.entity_id.split(".")[0], "set_value", {
      entity_id: volume.entity_id,
      value,
    }).catch(() => this._releaseVolume());
  }

  private _releaseVolume(): void {
    window.clearTimeout(this._volumeTimer);
    this._dragging = false;
    this._chosenVolume = undefined;
  }

  // --- Actions and helpers --------------------------------------------------

  private _togglePower(): void {
    const id = this._config!.power_entity!;
    const on = this._state(id)?.state === "on";
    const confirm = on && this._config!.confirm_power_off !== false;
    // Home Assistant runs the action and shows its own confirmation dialog.
    this._fire("hass-action", {
      action: "tap",
      config: {
        tap_action: {
          action: "perform-action",
          perform_action: `homeassistant.turn_${on ? "off" : "on"}`,
          target: { entity_id: id },
          ...(confirm ? { confirmation: { text: this._t("confirm_off") } } : {}),
        },
      },
    });
  }

  private _hasProblem(id: string): boolean {
    const entity = this._state(id);
    if (!entity) return false;
    const offIsProblem = OFF_IS_PROBLEM.includes(entity.attributes.device_class);
    return entity.state === (offIsProblem ? "off" : "on");
  }

  private _state(id?: string): HassEntity | undefined {
    return id ? this.hass?.states[id] : undefined;
  }

  private _moreInfo(entityId: string): void {
    this._fire("hass-more-info", { entityId });
  }

  private _fire(type: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }

  private _t(key: TextKey): string {
    return t(this.hass?.language, key);
  }

  // Sizes, colors and theme variables follow the Mushroom cards, so the card
  // fits next to them and picks up Mushroom themes. Mushroom isn't required.
  static styles = css`
    :host {
      --spacing: var(--mush-spacing, 10px);
      --icon-size: var(--mush-icon-size, 36px);
      --control-height: var(--mush-control-height, 42px);
      --control-spacing: var(--mush-control-spacing, 12px);
      --blue: var(--mush-rgb-blue, 33, 150, 243);
      --green: var(--mush-rgb-green, 76, 175, 80);
      --orange: var(--mush-rgb-orange, 255, 152, 0);
      --red: var(--mush-rgb-red, 244, 67, 54);
      --grey: var(--mush-rgb-disabled, 158, 158, 158);
      --volume: var(--mush-rgb-state-media-player, var(--mush-rgb-indigo, 63, 81, 181));
    }
    ha-card {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      justify-content: center;
      height: 100%;
      overflow: hidden;
    }
    .not-found {
      padding: 12px;
      color: var(--error-color);
    }
    .row {
      display: flex;
      align-items: center;
      gap: var(--spacing);
      padding: var(--spacing);
    }
    .info {
      flex: 1;
      min-width: 0;
      /* A long title must not widen the card inside grid or expander cards. */
      contain: inline-size;
      display: flex;
      flex-direction: column;
    }
    .primary,
    .secondary {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .primary {
      font-size: var(--mush-card-primary-font-size, 14px);
      font-weight: var(--mush-card-primary-font-weight, 500);
      line-height: var(--mush-card-primary-line-height, 20px);
      letter-spacing: var(--mush-card-primary-letter-spacing, 0.1px);
      color: var(--mush-card-primary-color, var(--primary-text-color));
    }
    .secondary {
      font-size: var(--mush-card-secondary-font-size, 12px);
      font-weight: var(--mush-card-secondary-font-weight, 400);
      line-height: var(--mush-card-secondary-line-height, 16px);
      letter-spacing: var(--mush-card-secondary-letter-spacing, 0.4px);
      color: var(--mush-card-secondary-color, var(--primary-text-color));
    }
    .scrolling {
      text-overflow: clip;
    }
    .scrolling span {
      display: inline-block;
    }
    .shape {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      width: var(--icon-size);
      height: var(--icon-size);
      margin: 0;
      padding: 0;
      border: none;
      border-radius: var(--mush-icon-border-radius, 50%);
      font-size: var(--icon-size);
      line-height: 0;
      cursor: pointer;
      color: rgb(var(--color));
      background-color: rgba(var(--color), 0.2);
      transition:
        background-color 280ms ease-out,
        color 280ms ease-in-out;
      -webkit-tap-highlight-color: transparent;
      --mdc-icon-size: var(--mush-icon-symbol-size, 0.667em);
    }
    .shape:disabled {
      cursor: default;
      opacity: 0.6;
    }
    .shape.busy {
      opacity: 1;
    }
    .shape:focus-visible,
    .signal:focus-visible,
    .slider:focus-visible {
      outline: 2px solid var(--primary-color);
      outline-offset: -2px;
    }
    .signal {
      flex: none;
      box-sizing: border-box;
      display: flex;
      align-items: flex-end;
      gap: 2px;
      height: var(--icon-size);
      margin: 0;
      padding: 10px 2px;
      border: none;
      background: none;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
    }
    .signal span {
      width: 4px;
      height: 25%;
      border-radius: 1px;
      background-color: rgba(var(--color), 0.2);
    }
    .signal span:nth-child(2) {
      height: 50%;
    }
    .signal span:nth-child(3) {
      height: 75%;
    }
    .signal span:nth-child(4) {
      height: 100%;
    }
    .signal .lit {
      background-color: rgb(var(--color));
    }
    .blue {
      --color: var(--blue);
    }
    .green {
      --color: var(--green);
    }
    .orange {
      --color: var(--orange);
    }
    .red {
      --color: var(--red);
    }
    .disabled {
      --color: var(--grey);
    }
    .slider {
      position: relative;
      flex: none;
      height: var(--control-height);
      margin: 0 var(--control-spacing) var(--control-spacing);
      border-radius: var(--mush-control-border-radius, 12px);
      overflow: hidden;
      cursor: pointer;
      touch-action: pan-y;
      user-select: none;
      -webkit-user-select: none;
      background-color: rgba(var(--volume), 0.2);
    }
    .slider.readonly {
      cursor: default;
    }
    .slider > * {
      pointer-events: none;
    }
    .active {
      position: absolute;
      inset: 0;
      clip-path: inset(0 calc(100% - var(--share) * 100%) 0 0);
      background-color: rgb(var(--volume));
      transition: clip-path 180ms ease-in-out;
    }
    .dragging .active {
      transition: none;
    }
    .value {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
      padding-right: 12px;
      font-size: 12px;
      font-weight: 500;
      color: var(--primary-text-color);
      --mdc-icon-size: 18px;
    }
    .active .value {
      color: white;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    [AUDIO_RECEIVER_CARD_NAME]: AudioReceiverCard;
  }
}
