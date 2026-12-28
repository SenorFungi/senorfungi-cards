import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import type { HomeAssistant } from "../../shared/types";
import type { AudioReceiverCardConfig } from "./audio-receiver-card";
import { t, type TextKey } from "./translations";

const BINARY = { entity: { domain: "binary_sensor" } };
const SENSOR = { entity: { domain: "sensor" } };

const SCHEMA = [
  { name: "name", selector: { text: {} } },
  { name: "online_entity", required: true, selector: BINARY },
  { name: "playing_entity", selector: BINARY },
  { name: "title_entity", selector: SENSOR },
  { name: "artist_entity", selector: SENSOR },
  {
    name: "volume_entity",
    selector: { entity: { domain: ["number", "input_number", "sensor"] } },
  },
  { name: "signal_entity", selector: SENSOR },
  {
    name: "power_entity",
    selector: { entity: { domain: ["switch", "input_boolean", "light"] } },
  },
  { name: "shutdown_entity", selector: { entity: { domain: ["button", "input_button"] } } },
  { name: "confirm_power_off", default: true, selector: { boolean: {} } },
  {
    name: "problem_entities",
    selector: { entity: { domain: "binary_sensor", multiple: true } },
  },
  {
    name: "warning_entities",
    selector: { entity: { domain: "binary_sensor", multiple: true } },
  },
] as const;

@customElement("senorfungi-audio-receiver-card-editor")
export class AudioReceiverCardEditor extends LitElement {
  @property({ attribute: false }) public hass?: HomeAssistant;
  @state() private _config?: AudioReceiverCardConfig;

  public setConfig(config: AudioReceiverCardConfig): void {
    this._config = config;
  }

  protected render() {
    if (!this.hass || !this._config) return nothing;
    return html`
      <ha-form
        .hass=${this.hass}
        .data=${{ confirm_power_off: true, ...this._config }}
        .schema=${SCHEMA}
        .computeLabel=${(s: { name: string }) => t(this.hass?.language, `cfg_${s.name}` as TextKey)}
        @value-changed=${this._valueChanged}
      ></ha-form>
    `;
  }

  private _valueChanged(ev: CustomEvent): void {
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: ev.detail.value },
        bubbles: true,
        composed: true,
      }),
    );
  }
}
