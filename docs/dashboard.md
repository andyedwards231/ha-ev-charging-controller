# EV Charging panel

After the integration is installed and Home Assistant is restarted, EV Charging appears in the sidebar at `/ev-charging`. It is a native Home Assistant panel with Now and Plan pages. There is no dashboard to create, YAML to paste, or Lovelace resource to register.

The panel discovers entities by registry and scopes them to the integration entry you select. This supports installations with multiple configured vehicles without embedding vehicle-specific entity IDs in the panel. Select another entry to view its vehicle and tariff setup.

## Now

Now shows the battery, target, electricity price and charger, and says in a few words what the car is doing. The chart covers the next 24 hours: forecast battery level, planned charging, the target, the ready-by time and published prices. Prices at or below your price limit are teal. Touch or point at the chart for the figures at that time. **List** gives every planned period with its times, prices and cost.

Three cards show the cost to charge compared with starting now, when the target is reached, and whether the car is plugged in.

Forecasts use the integration's cached, bounded plan. The battery line starts from the current reading and uses the configured efficiency and margin. Cost is remaining estimated grid electricity, without earlier use or standing charges. "Starting now" is the same energy at the published prices from this moment, and is left out when those prices run out first. Times without a published price are marked **Prices not out yet**.

Forecasts assume the car is home and plugged in for the charging times. During Boost the chart still shows the price-based plan. When something needs attention, such as a passed ready-by time, a car limit below the target or a failed command, one message above the page says what to do.

## Plan

Choose how to charge:

- **Ready by** (deadline) uses the cheapest times before you need the car. Tap a day, then adjust the time in half hours.
- **No rush** (flexible) reaches the target whenever electricity is under the price limit.
- **Cheap only** (cheap top-up) charges whenever electricity is under the price limit, up to the car's own limit.

The target moves in steps of 5% and the price limit in steps of 0.5p. **Stick to the limit** stops "Ready by" paying more than the limit, even if the car may not be ready. For other values, use the integration's entities or its `set_request` action.

Changes appear at once and are saved together when you stop tapping, or when you leave the page. Only the settings you changed are sent. If Home Assistant refuses or does not confirm a change, the page returns to the saved value and says so.

**Auto / Paused**, **Boost** and **Watch only** act immediately. Watch only (monitoring only) shows the plan without operating the charger. Requested charging amps are shown for information; the integration does not change amps or the car's limit.

## Light and dark

The page follows Home Assistant's light or dark theme until you use the switch at the top right. That choice is then kept in the browser, so each device can differ.

## Updates and optional Lovelace example

HACS updates integration and panel code together. Install the update, restart Home Assistant and refresh the browser to load the new panel code. Integration settings and any existing Lovelace YAML are retained.

The integration discovers entities from Home Assistant's entity registry and listens for updates to relevant states. It adds no frontend polling, history queries or car requests. Unrelated state changes do not rebuild the panel. Forecast arrays are bounded and cached by the integration. Optionally exclude your Charging plan sensor from Recorder if you do not want historical snapshots of its attributes.

For users who want to place a card on a custom Lovelace dashboard, [examples/dashboard.yaml](../examples/dashboard.yaml) is an optional legacy example. It uses the bundled card and default entity IDs; update those IDs for your installation. The native sidebar panel does not depend on this YAML.

For a local simulated preview, serve the repository with `python -m http.server` and open `/tests/frontend/panel-preview.html`. It has no Home Assistant connection; its extra toolbar is only for development. The optional legacy card preview remains at `/tests/frontend/preview.html`.
