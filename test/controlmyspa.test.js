'use strict';

// Offline tests: every HTTP call to the ControlMySpa cloud is intercepted by
// nock, and any request without a matching interceptor fails the test.

// axios sends requests to a proxy named in the environment, which would bypass
// the interceptors below. Tests never need one.
for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy']) {
  delete process.env[name];
}

const { expect } = require('chai');
// nock 15 is an ES module; require() returns its namespace.
const nock = require('nock').default;

const ControlMySpa = require('../controlmyspa');

const API = 'https://iot.controlmyspa.com';
const IDM = 'https://idm.example.test';
const SPA_ID = '5f2a1b3c4d5e6f7a8b9c0d1e';

const idmBody = {
  mobileClientId: 'client-id',
  mobileClientSecret: 'client-secret',
  _links: {
    tokenEndpoint: { href: `${IDM}/oxauth/restv1/token` },
    refreshEndpoint: { href: `${IDM}/oxauth/restv1/token/refresh` },
    whoami: { href: `${API}/user-management/users/whoami` }
  }
};

function spaBody (overrides = {}) {
  return {
    _id: SPA_ID,
    serialNumber: '1234',
    currentState: {
      desiredTemp: '37.5',
      currentTemp: '36.0',
      heaterMode: 'READY',
      panelLock: false,
      components: [
        { componentType: 'PUMP', port: '0', value: 'OFF' },
        { componentType: 'PUMP', port: '1', value: 'OFF' },
        { componentType: 'BLOWER', port: '0', value: 'OFF' },
        { componentType: 'LIGHT', port: '0', value: 'OFF' },
        { componentType: 'FILTER', port: '0', value: 'OFF' },
        { componentType: 'FILTER', port: '1', value: 'OFF' }
      ],
      ...overrides
    }
  };
}

function spasPage (spas) {
  return { _embedded: { spas }, page: { size: 20, totalElements: spas.length } };
}

function basicAuth () {
  return 'Basic ' + Buffer.from('client-id:client-secret').toString('base64');
}

// Interceptors for a full, successful init() using the given access token.
function mockInit (token = 'token-1') {
  nock(API).get('/idm/tokenEndpoint').reply(200, idmBody);
  nock(IDM)
    .post('/oxauth/restv1/token')
    .matchHeader('authorization', basicAuth())
    .reply(200, { access_token: token, token_type: 'bearer' });
  nock(API)
    .get('/user-management/users/whoami')
    .matchHeader('authorization', `Bearer ${token}`)
    .reply(200, { _id: 'user-1', spaId: SPA_ID, email: 'user@example.test' });
  nock(API)
    .get('/spas')
    .query({ page: '0', pageSize: '20' })
    .matchHeader('authorization', `Bearer ${token}`)
    .reply(200, spasPage([spaBody()]));
}

async function initialisedSpa () {
  mockInit();
  const spa = new ControlMySpa('user@example.test', 'secret');
  const ok = await spa.init();
  expect(ok, 'init() in test setup').to.be.an('object');
  return spa;
}

function controlPath (action) {
  return `/mobile/control/${SPA_ID}/${action}`;
}

describe('ControlMySpa', function () {
  let originalLog, originalError, errors;

  before(function () {
    nock.disableNetConnect();
  });

  after(function () {
    nock.enableNetConnect();
  });

  beforeEach(function () {
    // The library logs freely; keep test output readable but record errors.
    originalLog = console.log;
    originalError = console.error;
    errors = [];
    console.log = () => {};
    console.error = (...args) => errors.push(args);
  });

  afterEach(function () {
    console.log = originalLog;
    console.error = originalError;
    const pending = nock.pendingMocks();
    nock.cleanAll();
    // A failed test usually leaves interceptors unused; only flag leftovers on
    // passing tests so one failure does not abort the rest of the run.
    if (this.currentTest.state === 'passed') {
      expect(pending, 'unused HTTP interceptors').to.deep.equal([]);
    }
  });

  describe('constructor', function () {
    it('defaults to celsius and stores the credentials', function () {
      const spa = new ControlMySpa('a@b.c', 'pw');
      expect(spa.celsius).to.equal(true);
      expect(spa.email).to.equal('a@b.c');
      expect(spa.password).to.equal('pw');
      expect(spa.currentSpa).to.equal(null);
      expect(spa.waitForResult).to.equal(false);
    });

    it('accepts fahrenheit', function () {
      expect(new ControlMySpa('a@b.c', 'pw', false).celsius).to.equal(false);
    });

    it('exposes a frozen filter interval enum in 15 minute steps', function () {
      const e = new ControlMySpa('a@b.c', 'pw').scheduleFilterIntervalEnum;
      expect(Object.isFrozen(e)).to.equal(true);
      expect(Object.keys(e)).to.have.lengthOf(97);
      expect(e.idisabled).to.equal(0);
      expect(e.i15minutes).to.equal(1);
      expect(e.i1hour).to.equal(4);
      expect(e.i9hours30minutes).to.equal(38);
      expect(e.i24hours).to.equal(96);
      // Values are contiguous 0..96.
      expect(Object.values(e)).to.deep.equal([...Array(97).keys()]);
    });
  });

  describe('isLoggedIn', function () {
    it('is false before login', function () {
      expect(new ControlMySpa('a@b.c', 'pw').isLoggedIn()).to.equal(false);
    });

    it('is true while the token is fresh and false once it expires', function () {
      const spa = new ControlMySpa('a@b.c', 'pw');
      spa.tokenData = { access_token: 't', expires_in: 900, timestamp: Date.now() };
      expect(spa.isLoggedIn()).to.equal(true);
      spa.tokenData.timestamp = Date.now() - 901 * 1000;
      expect(spa.isLoggedIn()).to.equal(false);
    });

    it('is false when the token response had no access token', function () {
      const spa = new ControlMySpa('a@b.c', 'pw');
      spa.tokenData = { expires_in: 900, timestamp: Date.now() };
      expect(spa.isLoggedIn()).to.equal(false);
    });
  });

  describe('init', function () {
    it('discovers endpoints, logs in, reads whoami and loads the first spa', async function () {
      mockInit('abc');
      const spa = new ControlMySpa('user@example.test', 'secret');

      const result = await spa.init();

      expect(result).to.deep.equal(spaBody());
      expect(spa.currentSpa._id).to.equal(SPA_ID);
      expect(spa.mobileClientId).to.equal('client-id');
      expect(spa.mobileClientSecret).to.equal('client-secret');
      expect(spa.tokenEndpoint).to.equal(`${IDM}/oxauth/restv1/token`);
      expect(spa.refreshEndpoint).to.equal(`${IDM}/oxauth/restv1/token/refresh`);
      expect(spa.whoami).to.equal(`${API}/user-management/users/whoami`);
      expect(spa.userInfo.spaId).to.equal(SPA_ID);
      expect(spa.spaId).to.equal(SPA_ID);
      expect(spa.tokenData.access_token).to.equal('abc');
      expect(spa.tokenData.expires_in).to.equal(900);
      expect(spa.isLoggedIn()).to.equal(true);
      expect(errors).to.deep.equal([]);
    });

    it('sends the credentials url-encoded with client basic auth', async function () {
      let body, contentType;
      nock(API).get('/idm/tokenEndpoint').reply(200, idmBody);
      nock(IDM)
        .post('/oxauth/restv1/token')
        .matchHeader('authorization', basicAuth())
        // nock 15 passes the intercepted request as a Fetch API Request.
        .reply(async function (request) {
          body = await request.text();
          contentType = request.headers.get('content-type');
          return [401, { error: 'invalid_grant' }];
        });

      const spa = new ControlMySpa('user+spa@example.test', 'p&ss=wörd');
      expect(await spa.init()).to.equal(false);

      expect(contentType).to.equal('application/x-www-form-urlencoded');
      expect(new URLSearchParams(body).get('username')).to.equal('user+spa@example.test');
      expect(new URLSearchParams(body).get('password')).to.equal('p&ss=wörd');
    });

    it('resolves false for invalid credentials and stops before whoami', async function () {
      nock(API).get('/idm/tokenEndpoint').reply(200, idmBody);
      nock(IDM).post('/oxauth/restv1/token').reply(401, { error: 'invalid_grant' });

      const spa = new ControlMySpa('wrong@example.test', 'wrong');
      expect(await spa.init()).to.equal(false);
      expect(spa.tokenData).to.equal(null);
      expect(spa.currentSpa).to.equal(null);
    });

    it('resolves false when the endpoint discovery fails', async function () {
      nock(API).get('/idm/tokenEndpoint').reply(503, 'unavailable');

      const spa = new ControlMySpa('user@example.test', 'secret');
      expect(await spa.init()).to.equal(false);
      expect(errors).to.have.lengthOf(1);
    });

    it('resolves false when the network is unreachable', async function () {
      nock(API).get('/idm/tokenEndpoint').replyWithError('connect ECONNREFUSED');

      const spa = new ControlMySpa('user@example.test', 'secret');
      expect(await spa.init()).to.equal(false);
    });

    it('resolves false when whoami fails', async function () {
      nock(API).get('/idm/tokenEndpoint').reply(200, idmBody);
      nock(IDM).post('/oxauth/restv1/token').reply(200, { access_token: 't' });
      nock(API).get('/user-management/users/whoami').reply(500);

      const spa = new ControlMySpa('user@example.test', 'secret');
      expect(await spa.init()).to.equal(false);
      expect(spa.currentSpa).to.equal(null);
    });
  });

  describe('getSpa', function () {
    it('refreshes currentSpa from the first spa in the list', async function () {
      const spa = await initialisedSpa();
      nock(API)
        .get('/spas')
        .query({ page: '0', pageSize: '20' })
        .reply(200, spasPage([spaBody({ currentTemp: '38.5' }), spaBody({ currentTemp: '10.0' })]));

      const result = await spa.getSpa();

      expect(result.currentState.currentTemp).to.equal('38.5');
      expect(spa.currentSpa).to.equal(result);
    });

    it('returns an empty object when the account has no spa', async function () {
      const spa = await initialisedSpa();
      nock(API).get('/spas').query(true).reply(200, { _embedded: { spas: [] } });

      expect(await spa.getSpa()).to.deep.equal({});
    });

    it('logs in again with a new token once the old one expired', async function () {
      const spa = await initialisedSpa();
      spa.tokenData.timestamp = Date.now() - 901 * 1000;

      nock(IDM).post('/oxauth/restv1/token').reply(200, { access_token: 'token-2' });
      nock(API)
        .get('/spas')
        .query(true)
        .matchHeader('authorization', 'Bearer token-2')
        .reply(200, spasPage([spaBody()]));

      expect(await spa.getSpa()).to.deep.equal(spaBody());
      expect(spa.tokenData.access_token).to.equal('token-2');
    });

    it('resolves false on a server error', async function () {
      const spa = await initialisedSpa();
      nock(API).get('/spas').query(true).reply(500);

      expect(await spa.getSpa()).to.equal(false);
    });
  });

  describe('control commands', function () {
    // Each command posts JSON to /mobile/control/<spaId>/<action> with the
    // bearer token and resolves true on success.
    const cases = [
      { name: 'setTemp(38)', call: s => s.setTemp(38), action: 'setDesiredTemp', body: { desiredTemp: '38.0' } },
      { name: 'setTemp(37.25)', call: s => s.setTemp(37.25), action: 'setDesiredTemp', body: { desiredTemp: '37.3' } },
      { name: 'setTempRangeHigh()', call: s => s.setTempRangeHigh(), action: 'setTempRange', body: { desiredState: 'HIGH' } },
      { name: 'setTempRangeLow()', call: s => s.setTempRangeLow(), action: 'setTempRange', body: { desiredState: 'LOW' } },
      { name: 'lockPanel()', call: s => s.lockPanel(), action: 'setPanel', body: { desiredState: 'LOCK_PANEL' } },
      { name: 'unlockPanel()', call: s => s.unlockPanel(), action: 'setPanel', body: { desiredState: 'UNLOCK_PANEL' } },
      {
        name: "setJetState(1, 'HIGH')",
        call: s => s.setJetState(1, 'HIGH'),
        action: 'setJetState',
        body: { deviceNumber: '1', desiredState: 'HIGH', originatorId: 'optional-Jet' }
      },
      {
        name: "setBlowerState(0, 'OFF')",
        call: s => s.setBlowerState(0, 'OFF'),
        action: 'setBlowerState',
        body: { deviceNumber: '0', desiredState: 'OFF', originatorId: 'optional-Blower' }
      },
      {
        name: "setLightState(0, 'HIGH')",
        call: s => s.setLightState(0, 'HIGH'),
        action: 'setLightState',
        body: { deviceNumber: '0', desiredState: 'HIGH', originatorId: 'optional-Light' }
      },
      { name: 'toggleHeaterMode()', call: s => s.toggleHeaterMode(), action: 'toggleHeaterMode', body: { originatorId: '' } },
      {
        name: 'setFilterCycleIntervalSchedule(1, i9hours30minutes, 20:00)',
        call: s => s.setFilterCycleIntervalSchedule(1, s.scheduleFilterIntervalEnum.i9hours30minutes, '20:00'),
        action: 'setFilterCycleIntervalsSchedule',
        body: { deviceNumber: '1', originatorId: 'optional-filtercycle', intervalNumber: 38, time: '20:00' }
      },
      {
        // The library pre-escapes "/" as "\/" before JSON encoding (behaviour
        // kept as-is; not verified against the live API here).
        name: 'setTime 24h',
        call: s => s.setTime('01/24/2024', '23:11'),
        action: 'setTime',
        body: { date: '01\\/24\\/2024', time: '23:11', military_format: 'TRUE' }
      },
      {
        name: 'setTime 12h',
        call: s => s.setTime('01/24/2024', '11:11', false),
        action: 'setTime',
        body: { date: '01\\/24\\/2024', time: '11:11', military_format: 'FALSE' }
      }
    ];

    for (const c of cases) {
      it(`${c.name} posts to ${c.action}`, async function () {
        const spa = await initialisedSpa();
        nock(API)
          .post(controlPath(c.action), c.body)
          .matchHeader('authorization', 'Bearer token-1')
          .matchHeader('content-type', /application\/json/)
          .reply(200, {});

        expect(await c.call(spa)).to.equal(true);
      });

      it(`${c.name} resolves false when the API rejects it`, async function () {
        const spa = await initialisedSpa();
        nock(API).post(controlPath(c.action)).reply(500, { message: 'boom' });

        expect(await c.call(spa)).to.equal(false);
      });
    }

    for (const method of ['setJetState', 'setBlowerState', 'setLightState']) {
      it(`${method} rejects states other than OFF/HIGH without calling the API`, async function () {
        const spa = await initialisedSpa();
        // No interceptor: a request would fail with a nock "no match" error.
        expect(await spa[method](0, 'LOW')).to.equal(false);
        expect(await spa[method](0, 'on')).to.equal(false);
      });
    }

    it('logs in first when the token has expired', async function () {
      const spa = await initialisedSpa();
      spa.tokenData.timestamp = 0;
      nock(IDM).post('/oxauth/restv1/token').reply(200, { access_token: 'token-2' });
      nock(API)
        .post(controlPath('setDesiredTemp'), { desiredTemp: '36.5' })
        .matchHeader('authorization', 'Bearer token-2')
        .reply(200, {});

      expect(await spa.setTemp(36.5)).to.equal(true);
    });

    it('resolves false instead of throwing when called before init()', async function () {
      const spa = new ControlMySpa('user@example.test', 'secret');
      expect(await spa.setTemp(38)).to.equal(false);
      expect(await spa.getSpa()).to.equal(false);
    });
  });

  describe('waitForResult', function () {
    let sleeps;

    async function waitingSpa () {
      const spa = await initialisedSpa();
      spa.waitForResult = true;
      sleeps = [];
      spa.sleep = ms => { sleeps.push(ms); return Promise.resolve(); };
      return spa;
    }

    function mockRefresh (state) {
      nock(API).get('/spas').query(true).reply(200, spasPage([spaBody(state)]));
    }

    it('waits 5 s and returns the refreshed spa after setJetState', async function () {
      const spa = await waitingSpa();
      nock(API).post(controlPath('setJetState')).reply(200, {});
      const components = spaBody().currentState.components.map(c =>
        c.componentType === 'PUMP' && c.port === '0' ? { ...c, value: 'HIGH' } : c);
      mockRefresh({ components });

      const result = await spa.setJetState(0, 'HIGH');

      expect(sleeps).to.deep.equal([5000]);
      expect(result.currentState.components[0].value).to.equal('HIGH');
      expect(spa.currentSpa).to.equal(result);
    });

    it('returns the refreshed spa after lockPanel', async function () {
      const spa = await waitingSpa();
      nock(API).post(controlPath('setPanel')).reply(200, {});
      mockRefresh({ panelLock: true });

      const result = await spa.lockPanel();

      expect(sleeps).to.deep.equal([5000]);
      expect(result.currentState.panelLock).to.equal(true);
    });

    it('returns the refreshed spa after toggleHeaterMode', async function () {
      const spa = await waitingSpa();
      nock(API).post(controlPath('toggleHeaterMode')).reply(200, {});
      mockRefresh({ heaterMode: 'REST' });

      const result = await spa.toggleHeaterMode();

      expect(result.currentState.heaterMode).to.equal('REST');
    });

    it('returns the refreshed spa after setTempRangeHigh', async function () {
      const spa = await waitingSpa();
      nock(API).post(controlPath('setTempRange')).reply(200, {});
      mockRefresh({ tempRange: 'HIGH' });

      const result = await spa.setTempRangeHigh();

      expect(result.currentState.tempRange).to.equal('HIGH');
    });

    it('does not wait for setTemp, which has no refresh step', async function () {
      const spa = await waitingSpa();
      nock(API).post(controlPath('setDesiredTemp')).reply(200, {});

      expect(await spa.setTemp(38)).to.equal(true);
      expect(sleeps).to.deep.equal([]);
    });
  });
});
