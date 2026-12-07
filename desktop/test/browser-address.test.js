// Needs Electron's module loader only for require('electron') at the top of the controller, so it stubs it.
const Module = require('node:module');
const test = require('node:test');
const assert = require('node:assert/strict');
const real = Module._load;

Module._load = function (request, ...rest) {
	return request === 'electron' ? {} : real.call(this, request, ...rest);
};
const { isPrivateAddress } = require('../browser/controller');

Module._load = real;

test('addresses that are not the public internet are private, however they are written', () => {
	for (const a of [
		'127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.1.1', '198.18.0.1', '224.0.0.1',
		'::1', '::', 'fe80::1', 'fec0::1', 'fc00::1', 'fd12::1', 'ff02::1',
		'::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:c0a8:101', '::7f00:1', '::a00:1', '64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '2002:a9fe:a9fe::',
		'not an address'.replace(/ /g, ':')
	]) assert.equal(isPrivateAddress(a), true, a);
});

test('public addresses are public, including ones that merely look similar', () => {
	for (const a of ['8.8.8.8', '93.184.216.34', '151.101.0.223', '172.32.0.1', '2606:4700::1111', '2a04:4e42::319', '::ffff:808:808', '64:ff9b::808:808', '2002:808:808::']) {
		assert.equal(isPrivateAddress(a), false, a);
	}
});
