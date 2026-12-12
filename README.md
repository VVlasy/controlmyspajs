
<p align="center">
<img src="https://gitlab.com/VVlasy/controlmyspajs/-/raw/001917116dd56dfbe79ee8aea1665f7ff0682ecd/graphics/logo-transparent.png" width="150">
</p>

<span align="center">

# ControlMySpaJs
</span>

A library to facilitate connection to ControlMySpa API by Balboa

### Installation
```
npm i controlmyspajs
```

### Examples:

```js
const ControlMySpa = require('controlmyspajs');


let spa = new ControlMySpa("email@mail.mail", "password"); // uses celsius
// let spaFahrenheit = new ControlMySpa("email@mail.mail", "password", false);

spa.init().then((result) => {
    if (result) {
        console.log("Spa init success.");
        spa.waitForResult = true;
        console.log(spa.currentSpa);


        // available function calls
        
        spa.getSpa(); //refresh values for spa
        spa.toggleHeaterMode();
        spa.setTemp(38.5);
        spa.setTempRangeHigh();
        spa.setTempRangeLow();
        spa.setTime("24/01/2024/", "23:11", true) // true for 24H time format, false for 12 hour clock, default true
        spa.lockPanel();
        spa.unlockPanel();
        spa.setJetState(0, "OFF"); // "OFF"/"HIGH"
        spa.setBlowerState(0, "HIGH"); // "OFF"/"HIGH"
        spa.setLightState(0, "HIGH"); // "OFF"/"HIGH"

        spa.setFilterCycleIntervalSchedule(0, spa.scheduleFilterIntervalEnum.i9hours30minutes, "20:00");         
    } else {
        console.log("Spa init failed.");
    };
});
```

### Supported features
    - get spa status
    - set temperature
    - set temperature range
    - set time
    - toggle heater mode
    - lock/unlock panel
    - Control Jets, Blowers and Lights
    - set filter cycle intervals

* additional feature support can be added, I added all features my spa supported, although for me to add features from your spa I will need login credentials to sniff the API calls. Or you can sniff them yourself and send me the logs

### Development

```
npm ci
npm test
```

The tests run offline: every request to the ControlMySpa cloud is mocked with [nock](https://github.com/nock/nock), so no account is needed. CI runs them on every pull request and push to `master`.

### Releasing

- Publish a GitHub release tagged `vX.Y.Z` (matching `package.json`), or run the **Publish to npm** workflow by hand with a version bump.
- Dependabot updates that pass the tests are merged automatically. When one changes a runtime dependency (`dependencies` in `package.json`), a patch release is published automatically.
- Publishing uses npm trusted publishing (OIDC), configured for `npm-publish.yml` on npmjs.com.
