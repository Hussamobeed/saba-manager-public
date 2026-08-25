// @ts-nocheck
// Mechanical cloud port of SABA RouterOS behavior; only the socket adapter differs.
import { connectRouterOS, type RouterOSConnection } from './mikrotikClient.ts';

type RouterRecord = Record<string, string>;
type CompatibilityClient = {
  write(command: string, words?: string[]): Promise<RouterRecord[]>;
  close(): void;
};

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

async function createCompatibilityClient(options: { host: string; user: string; password: string; port: number; tls?: { rejectUnauthorized?: boolean } }): Promise<CompatibilityClient> {
  const client: RouterOSConnection = await connectRouterOS({
    host: options.host,
    username: options.user,
    password: options.password,
    port: options.port,
    ssl: Boolean(options.tls),
    timeoutMs: Number(Deno.env.get('ROUTER_TIMEOUT_SECONDS') || 10) * 1000,
  });
  // The original Node client multiplexed simultaneous commands. This minimal
  // Deno TCP client reads one RouterOS sentence stream, so every command must
  // complete before the next read begins; otherwise concurrent dashboard calls
  // consume one another's replies and appear as HTTP 500 errors.
  let queue: Promise<void> = Promise.resolve();
  const write = (command: string, words: string[] = []) => {
    const task = queue.then(() => client.command([command, ...words]));
    queue = task.then(() => undefined, () => undefined);
    return task;
  };
  return {
    write,
    close: () => client.close(),
  };
}

const GIB = 1024 ** 3;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CARD_CREATION_MARKER = 'SABA-CREATED';
const IMPORT_MARKER = 'SABA-IMPORT';
// Used only to read cards and resumable imports created by releases before SABA.
const LEGACY_BRAND = ['MY', 'TIK'].join('');
const LEGACY_CARD_CREATION_MARKER = `${LEGACY_BRAND}-CREATED`;
const LEGACY_IMPORT_MARKER = `${LEGACY_BRAND}-IMPORT`;
const DEFAULT_BULK_IMPORT_CONCURRENCY = 12;
const MAX_BULK_IMPORT_CONCURRENCY = 24;
const ROUTEROS6_IMPORT_SCRIPT_BYTES = 2_400;
const ROUTEROS6_RB1100_IMPORT_SCRIPT_BYTES = 27_000;
const ROUTEROS7_IMPORT_SCRIPT_BYTES = 12_000;

export class RouterServiceError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'RouterServiceError';
    this.status = status;
  }
}

function value(record, key, fallback = '') {
  const candidate = record?.[key];
  return candidate === undefined || candidate === null ? fallback : candidate;
}

function numeric(valueToParse, fallback = 0) {
  const result = Number(valueToParse);
  return Number.isFinite(result) ? result : fallback;
}

function generateCode(length = 8) {
  const bytes = randomBytes(length);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
}

function generateNumericCode(length = 8) {
  const bytes = randomBytes(length);
  return Array.from(bytes, (byte) => String(byte % 10)).join('');
}

function sequentialNumericCodes({ prefix, length, count, startNumber = '1' }) {
  const normalizedPrefix = String(prefix || '').trim();
  const normalizedStartNumber = String(startNumber ?? '1').trim();
  if (!/^\d{0,15}$/.test(normalizedPrefix)) throw new RouterServiceError('Card-number prefix must contain digits only and be at most 15 digits.', 400);
  if (!/^\d{1,16}$/.test(normalizedStartNumber)) throw new RouterServiceError('Sequential start number must contain digits only.', 400);
  if (!Number.isInteger(length) || length < 4 || length > 16) throw new RouterServiceError('Card-number length must be an integer between 4 and 16.', 400);
  if (normalizedPrefix.length >= length) throw new RouterServiceError('Card-number prefix must be shorter than the total card-number length.', 400);
  const suffixLength = length - normalizedPrefix.length;
  const limit = 10n ** BigInt(suffixLength);
  const start = BigInt(normalizedStartNumber);
  if (start + BigInt(count) > limit) throw new RouterServiceError('The selected count exceeds the available sequential number range for this prefix and length.', 400);
  return Array.from({ length: count }, (_unused, index) => `${normalizedPrefix}${(start + BigInt(index)).toString().padStart(suffixLength, '0')}`);
}

export class RouterOSService {
  constructor({ clientFactory } = {}) {
    this.clientFactory = clientFactory || ((options) => createCompatibilityClient(options));
  }

  async testConnection(connection) {
    return this.#withConnection(connection, async (client) => {
      const [[identity], [resource]] = await Promise.all([
        client.write('/system/identity/print'),
        client.write('/system/resource/print'),
      ]);
      const version = value(resource, 'version', 'unknown');
      const majorVersion = this.#majorRouterVersion(version);
      return {
        identity: value(identity, 'name', connection.host),
        boardName: value(resource, 'board-name') || value(resource, 'platform') || '',
        version,
        majorVersion,
        userManagerMode: majorVersion === 6 ? 'legacy-v6' : majorVersion >= 7 ? 'v7' : 'probe',
      };
    });
  }

  async dashboard(connection) {
    return this.#withConnection(connection, async (client) => {
      const [users, profiles, active, hosts] = await Promise.all([
        client.write('/ip/hotspot/user/print'),
        client.write('/ip/hotspot/user/profile/print'),
        client.write('/ip/hotspot/active/print'),
        client.write('/ip/hotspot/host/print'),
      ]);
      const onlineHosts = hosts.filter((host) => value(host, 'bypassed') !== 'true');
      return {
        counts: {
          vouchers: users.length,
          profiles: profiles.length,
          active: active.length,
          clients: onlineHosts.length,
        },
        active: await this.#activeUsers(client, active),
      };
    });
  }

  async listVouchers(connection) {
    return this.#withConnection(connection, async (client) => {
      const users = await client.write('/ip/hotspot/user/print');
      return users.map((item) => ({
        id: value(item, '.id'),
        name: value(item, 'name'),
        uptime: value(item, 'uptime'),
        dynamic: value(item, 'dynamic'),
        disabled: value(item, 'disabled'),
        profile: value(item, 'profile'),
        comment: value(item, 'comment'),
        limitUptime: value(item, 'limit-uptime'),
        limitBytes: value(item, 'limit-bytes-total'),
        bytesIn: value(item, 'bytes-in'),
        bytesOut: value(item, 'bytes-out'),
      }));
    });
  }

  async getVoucherQrData(connection, name) {
    const target = String(name || '').trim();
    if (!target) throw new RouterServiceError('Voucher name is required.', 400);
    return this.#withConnection(connection, async (client) => {
      const users = await client.write('/ip/hotspot/user/print', [`?name=${target}`]);
      const user = users[0];
      if (!user) throw new RouterServiceError('Voucher was not found.', 404);
      return {
        name: value(user, 'name'),
        password: value(user, 'password'),
        limitUptime: value(user, 'limit-uptime'),
        limitBytes: value(user, 'limit-bytes-total'),
      };
    });
  }

  async createVoucher(connection, input) {
    const voucher = this.#validateVoucher(input);
    return this.#withConnection(connection, async (client) => {
      await client.write('/ip/hotspot/user/add', this.#voucherWords(voucher));
      return { name: voucher.username, password: voucher.password };
    });
  }

  async createVoucherBatch(connection, input) {
    const count = numeric(input.count);
    if (!Number.isInteger(count) || count < 1 || count > 50) {
      throw new RouterServiceError('Voucher count must be an integer between 1 and 50.', 400);
    }
    const sharedFields = this.#validateVoucher({ ...input, username: 'batch-placeholder', password: 'batch-placeholder' });
    const samePassword = input.samePassword === true || input.samePassword === 'true';

    return this.#withConnection(connection, async (client) => {
      const vouchers = [];
      for (let index = 0; index < count; index += 1) {
        const username = generateCode();
        const password = samePassword ? username : generateCode();
        const voucher = { ...sharedFields, username, password };
        await client.write('/ip/hotspot/user/add', this.#voucherWords(voucher));
        vouchers.push({ name: username, password });
      }
      return vouchers;
    });
  }

  async deleteVoucher(connection, name) {
    return this.#removeByField(connection, '/ip/hotspot/user', 'name', name, 'Voucher');
  }

  async listProfiles(connection) {
    return this.#withConnection(connection, async (client) => {
      const profiles = await client.write('/ip/hotspot/user/profile/print');
      return profiles.map((item) => ({
        id: value(item, '.id'),
        name: value(item, 'name'),
        idleTimeout: value(item, 'idle-timeout'),
        keepaliveTimeout: value(item, 'keepalive-timeout'),
        statusAutorefresh: value(item, 'status-autorefresh'),
        sharedUsers: value(item, 'shared-users'),
        rateLimit: value(item, 'rate-limit'),
        macCookieTimeout: value(item, 'mac-cookie-timeout'),
        addressList: value(item, 'address-list'),
        default: value(item, 'default'),
      }));
    });
  }

  async createProfile(connection, input) {
    const name = String(input.name || '').trim();
    const sharedUsers = numeric(input.sharedUsers, 1);
    const uploadLimit = String(input.uploadLimit || '256k').trim();
    const downloadLimit = String(input.downloadLimit || '512k').trim();
    if (!name || name.length > 64 || !Number.isInteger(sharedUsers) || sharedUsers < 0 || !uploadLimit || !downloadLimit) {
      throw new RouterServiceError('Enter a valid profile name, user limit, and upload/download rates.', 400);
    }

    return this.#withConnection(connection, async (client) => {
      await client.write('/ip/hotspot/user/profile/add', [
        `=name=${name}`,
        '=idle-timeout=00:05:00',
        '=keepalive-timeout=00:05:00',
        '=status-autorefresh=00:01:00',
        `=shared-users=${sharedUsers}`,
        `=rate-limit=${uploadLimit}/${downloadLimit}`,
        '=mac-cookie-timeout=24:00:00',
        '=address-list=userVoucher',
        '=transparent-proxy=yes',
      ]);
      return { name };
    });
  }

  async deleteProfile(connection, name) {
    return this.#removeByField(connection, '/ip/hotspot/user/profile', 'name', name, 'Profile');
  }

  async listClients(connection) {
    return this.#withConnection(connection, async (client) => {
      const [hosts, leases, active] = await Promise.all([
        client.write('/ip/hotspot/host/print'),
        client.write('/ip/dhcp-server/lease/print'),
        client.write('/ip/hotspot/active/print'),
      ]);
      const hostnameByMac = new Map(leases.map((lease) => [value(lease, 'mac-address'), value(lease, 'host-name')]));
      const usernameByMac = new Map(active.map((session) => [value(session, 'mac-address'), value(session, 'user')]));
      return hosts
        .filter((item) => value(item, 'bypassed') !== 'true')
        .map((item) => ({
          id: value(item, '.id'),
          mac: value(item, 'mac-address'),
          address: value(item, 'address'),
          toAddress: value(item, 'to-address'),
          server: value(item, 'server'),
          uptime: value(item, 'uptime'),
          idleTime: value(item, 'idle-time'),
          authorized: value(item, 'authorized'),
          comment: value(item, 'comment') || hostnameByMac.get(value(item, 'mac-address')) || '',
          username: value(item, 'user') || usernameByMac.get(value(item, 'mac-address')) || '',
          bytesIn: value(item, 'bytes-in'),
          bytesOut: value(item, 'bytes-out'),
        }));
    });
  }

  async disconnectActive(connection, macAddress) {
    const mac = this.#requiredMac(macAddress);
    return this.#withConnection(connection, async (client) => {
      await this.#removeAllByField(client, '/ip/hotspot/active', 'mac-address', mac);
      return { mac };
    });
  }

  async removeClient(connection, macAddress) {
    const mac = this.#requiredMac(macAddress);
    return this.#withConnection(connection, async (client) => {
      await this.#removeAllByField(client, '/ip/hotspot/active', 'mac-address', mac);
      await this.#removeAllByField(client, '/ip/hotspot/host', 'mac-address', mac);
      return { mac };
    });
  }

  async listUserManagerTemplates(connection) {
    if (this.#isLegacyV6(connection)) return this.#legacyListUserManagerTemplates(connection);
    return this.#withConnection(connection, async (client) => {
      const [profiles, limitations, links, assignments] = await Promise.all([
        client.write('/user-manager/profile/print'),
        client.write('/user-manager/limitation/print'),
        client.write('/user-manager/profile-limitation/print'),
        client.write('/user-manager/user-profile/print'),
      ]);
      const limitationByName = new Map(limitations.map((item) => [value(item, 'name'), item]));
      const linksByProfile = new Map();
      for (const link of links) {
        const profile = value(link, 'profile');
        if (!linksByProfile.has(profile)) linksByProfile.set(profile, []);
        linksByProfile.get(profile).push(link);
      }
      const assignmentsByProfile = new Map();
      for (const assignment of assignments) {
        const profile = value(assignment, 'profile');
        assignmentsByProfile.set(profile, (assignmentsByProfile.get(profile) || 0) + 1);
      }

      return profiles.map((profile) => {
        const profileName = value(profile, 'name');
        const linkedLimitations = (linksByProfile.get(profileName) || [])
          .map((link) => limitationByName.get(value(link, 'limitation')))
          .filter(Boolean);
        const limitation = linkedLimitations[0] || {};
        return {
          id: value(profile, '.id'),
          name: profileName,
          displayName: value(profile, 'name-for-users') || profileName,
          price: value(profile, 'price', '0.00'),
          validity: value(profile, 'validity', 'unlimited'),
          startsWhen: value(profile, 'starts-when', 'assigned'),
          sharedUsers: value(profile, 'override-shared-users', 'off'),
          limitationNames: linkedLimitations.map((item) => value(item, 'name')),
          uptimeLimit: value(limitation, 'uptime-limit'),
          downloadLimit: value(limitation, 'download-limit'),
          uploadLimit: value(limitation, 'upload-limit'),
          assignedUsers: assignmentsByProfile.get(profileName) || 0,
        };
      });
    });
  }

  async listUserManagerCustomers(connection) {
    const legacy = this.#isLegacyV6(connection);
    const customerPath = legacy ? '/tool/user-manager/customer/print' : '/user-manager/customer/print';
    const userPath = legacy ? '/tool/user-manager/user/print' : '/user-manager/user/print';
    return this.#withConnection(connection, async (client) => {
      let customers = [];
      try {
        customers = await client.write(customerPath);
      } catch {
        customers = [];
      }
      let names = customers.map((customer) => value(customer, 'name') || value(customer, 'customer')).filter(Boolean);
      if (!names.length) {
        try {
          const users = await client.write(userPath);
          names = users.map((user) => value(user, 'customer')).filter(Boolean);
        } catch {
          names = [];
        }
      }
      const unique = [...new Set(names.map((name) => String(name).trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right));
      return unique.length ? unique : ['admin'];
    });
  }

  async createUserManagerTemplate(connection, input) {
    if (this.#isLegacyV6(connection)) return this.#legacyCreateUserManagerTemplate(connection, input);
    const template = this.#validateUserManagerTemplate(input);
    return this.#withConnection(connection, async (client) => {
      const existing = await client.write('/user-manager/profile/print', [`?name=${template.name}`]);
      if (existing.length) throw new RouterServiceError('A User Manager template with this name already exists.', 409);

      const limitationName = `saba-${template.name}`.slice(0, 63);
      await client.write('/user-manager/limitation/add', this.#templateLimitationWords(limitationName, template));
      try {
        await client.write('/user-manager/profile/add', [
          `=name=${template.name}`,
          `=name-for-users=${template.displayName}`,
          `=price=${template.price}`,
          `=validity=${template.validity}`,
          `=starts-when=${template.startsWhen}`,
          `=override-shared-users=${template.sharedUsers}`,
          `=comment=${template.comment}`,
        ]);
        await client.write('/user-manager/profile-limitation/add', [
          `=profile=${template.name}`,
          `=limitation=${limitationName}`,
        ]);
      } catch (error) {
        await this.#removeAllByField(client, '/user-manager/profile-limitation', 'profile', template.name).catch(() => {});
        await this.#removeAllByField(client, '/user-manager/profile', 'name', template.name).catch(() => {});
        await this.#removeAllByField(client, '/user-manager/limitation', 'name', limitationName).catch(() => {});
        throw error;
      }
      return { name: template.name, limitationName };
    });
  }

  async deleteUserManagerTemplate(connection, name) {
    if (this.#isLegacyV6(connection)) return this.#legacyDeleteUserManagerTemplate(connection, name);
    const target = this.#validateUserManagerName(name, 'Template name');
    return this.#withConnection(connection, async (client) => {
      const [profiles, assignments, links] = await Promise.all([
        client.write('/user-manager/profile/print', [`?name=${target}`]),
        client.write('/user-manager/user-profile/print', [`?profile=${target}`]),
        client.write('/user-manager/profile-limitation/print', [`?profile=${target}`]),
      ]);
      if (!profiles.length) throw new RouterServiceError('User Manager template was not found.', 404);
      if (assignments.length) {
        throw new RouterServiceError(`Template is assigned to ${assignments.length} user profile record(s) and cannot be deleted.`, 409);
      }
      const limitationNames = links.map((link) => value(link, 'limitation')).filter(Boolean);
      for (const link of links) {
        const id = value(link, '.id');
        if (id) await client.write('/user-manager/profile-limitation/remove', [`=.id=${id}`]);
      }
      await this.#removeAllByField(client, '/user-manager/profile', 'name', target);
      for (const limitationName of limitationNames) {
        const remainingLinks = await client.write('/user-manager/profile-limitation/print', [`?limitation=${limitationName}`]);
        if (!remainingLinks.length) await this.#removeAllByField(client, '/user-manager/limitation', 'name', limitationName);
      }
      return { name: target };
    });
  }

  async importUserManagerUsers(connection, input, options = {}) {
    const legacy = this.#isLegacyV6(connection);
    const batch = this.#validateUserManagerImport(input);
    return this.#withConnection(connection, (client) => this.#importUserManagerUsersByScript(client, batch, { legacy, maxSourceBytes: this.#importScriptByteLimit(connection, legacy), ...options }));
  }

  async generateUserManagerUsers(connection, input) {
    if (this.#isLegacyV6(connection)) return this.#legacyGenerateUserManagerUsers(connection, input);
    const generation = this.#validateUserManagerGeneration(input);
    return this.#withConnection(connection, async (client) => {
      const [profiles, users] = await Promise.all([
        client.write('/user-manager/profile/print', [`?name=${generation.template}`]),
        client.write('/user-manager/user/print'),
      ]);
      if (!profiles.length) throw new RouterServiceError('Select an existing User Manager template.', 400);
      const existing = new Set(users.map((user) => value(user, 'name')).filter(Boolean));
      const usernames = this.#generationUsernames(generation, existing);
      const createdNames = [];
      const generated = [];
      try {
        for (const username of usernames) {
          const password = generation.samePassword ? username : generateNumericCode(generation.cardLength);
          await client.write('/user-manager/user/add', [
            `=name=${username}`,
            `=password=${password}`,
            '=disabled=no',
            `=first-name=${generation.routerFirstName}`,
            `=comment=${generation.routerComment}`,
          ]);
          createdNames.push(username);
          await client.write('/user-manager/user-profile/add', [
            `=user=${username}`,
            `=profile=${generation.template}`,
          ]);
          generated.push({ username, password, profile: generation.template, customer: generation.customer, comment: generation.comment });
        }
        return generated;
      } catch (error) {
        for (const username of createdNames) {
          await this.#removeAllByField(client, '/user-manager/user', 'name', username).catch(() => {});
        }
        throw error;
      }
    });
  }

  async listUserManagerSessions(connection) {
    if (this.#isLegacyV6(connection)) return this.#legacyListUserManagerSessions(connection);
    return this.#withConnection(connection, async (client) => {
      const sessions = await client.write('/user-manager/session/print', ['=.proplist=.id,user,started,ended,nas-port-id,nas-ip-address,uptime,active,status,download,upload']);
      return sessions
        .map((item) => ({
          id: value(item, '.id'),
          started: value(item, 'started'),
          ended: value(item, 'ended'),
          username: value(item, 'user'),
          nasPortId: value(item, 'nas-port-id'),
          nasIpAddress: value(item, 'nas-ip-address'),
          uptime: value(item, 'uptime'),
          active: value(item, 'active') === 'true',
          status: value(item, 'status'),
          download: value(item, 'download'),
          upload: value(item, 'upload'),
        }))
        .sort((left, right) => this.#routerDate(left.started) - this.#routerDate(right.started));
    });
  }

  async userManagerReport(connection) {
    if (this.#isLegacyV6(connection)) return this.#legacyUserManagerReport(connection);
    return this.#withConnection(connection, async (client) => {
      const [sessions, profiles, assignments] = await Promise.all([
        client.write('/user-manager/session/print'),
        client.write('/user-manager/profile/print'),
        client.write('/user-manager/user-profile/print'),
      ]);
      const profileByName = new Map(profiles.map((item) => [value(item, 'name'), item]));
      const profileByUser = this.#userProfileMap(assignments);
      const earliestByUser = new Map();
      for (const session of sessions) {
        const username = value(session, 'user');
        const started = value(session, 'started');
        if (!username || !started) continue;
        const previous = earliestByUser.get(username);
        if (!previous || this.#routerDate(started) < this.#routerDate(value(previous, 'started'))) earliestByUser.set(username, session);
      }
      return [...earliestByUser.entries()]
        .map(([username, session]) => {
          const profileName = profileByUser.get(username) || '';
          const profile = profileByName.get(profileName);
          return {
            firstLoginDate: value(session, 'started'),
            username,
            price: value(profile, 'price', '0.00'),
            profile: profileName || '—',
            nasPortId: value(session, 'nas-port-id', '—') || '—',
          };
        })
        .sort((left, right) => this.#routerDate(left.firstLoginDate) - this.#routerDate(right.firstLoginDate));
    });
  }

  async listOldUserManagerCards(connection, range = {}) {
    const dateRange = this.#validateOptionalDateRange(range);
    if (this.#isLegacyV6(connection)) return this.#legacyListOldUserManagerCards(connection, dateRange);
    return this.#withConnection(connection, async (client) => {
      const [users, assignments] = await Promise.all([
        client.write('/user-manager/user/print'),
        client.write('/user-manager/user-profile/print'),
      ]);
      const profileByUser = this.#userProfileMap(assignments);
      return users
        .map((user) => this.#cardRecord({
          id: value(user, '.id'),
          username: value(user, 'name'),
          profile: profileByUser.get(value(user, 'name')) || '—',
          creationDate: this.#creationDateFromUser(user),
          comment: value(user, 'comment'),
          disabled: value(user, 'disabled') === 'true' || value(user, 'disabled') === 'yes',
        }))
        .filter((card) => Boolean(card.creationDate))
        .filter((card) => this.#matchesCardDate(card.creationDate, dateRange))
        .sort((left, right) => this.#cardSort(left, right));
    });
  }

  async deleteOldUserManagerCards(connection, names) {
    const selected = this.#validateCardNames(names);
    if (this.#isLegacyV6(connection)) return this.#legacyDeleteOldUserManagerCards(connection, selected);
    return this.#withConnection(connection, async (client) => {
      const assignments = await client.write('/user-manager/user-profile/print');
      for (const assignment of assignments) {
        if (!selected.includes(value(assignment, 'user'))) continue;
        const id = value(assignment, '.id');
        if (id) await client.write('/user-manager/user-profile/remove', [`=.id=${id}`]);
      }
      const deleted = [];
      const missing = [];
      for (const username of selected) {
        const count = await this.#removeAllByField(client, '/user-manager/user', 'name', username);
        if (count) deleted.push(username); else missing.push(username);
      }
      return { deleted, missing };
    });
  }

  #isLegacyV6(connection) {
    return Number(connection?.router?.majorVersion) === 6;
  }

  #majorRouterVersion(version) {
    const match = String(version || '').match(/^(\d+)/);
    return match ? Number(match[1]) : 0;
  }

  async #legacyListOldUserManagerCards(connection, dateRange) {
    return this.#withConnection(connection, async (client) => {
      const [users, payments] = await Promise.all([
        client.write('/tool/user-manager/user/print'),
        client.write('/tool/user-manager/payment/print'),
      ]);
      const userByName = new Map(users.map((user) => [value(user, 'username') || value(user, 'name'), user]));
      const earliestPaymentByUser = new Map();
      for (const payment of payments) {
        const username = value(payment, 'user') || value(payment, 'username') || value(payment, 'name');
        const startTime = value(payment, 'start-time') || value(payment, 'from-time') || value(payment, 'trans-start') || value(payment, 'started');
        const creationDate = this.#routerDateKey(startTime);
        if (!username || !creationDate) continue;
        const current = earliestPaymentByUser.get(username);
        if (!current || creationDate < current.creationDate) earliestPaymentByUser.set(username, { payment, creationDate });
      }
      return [...earliestPaymentByUser.entries()]
        .filter(([username]) => userByName.has(username))
        .map(([username, entry]) => {
          const user = userByName.get(username);
          return this.#cardRecord({
            id: value(user, '.id'),
            username,
            profile: value(entry.payment, 'profile') || value(user, 'actual-profile') || '—',
            creationDate: entry.creationDate,
            comment: value(user, 'comment') || value(entry.payment, 'comment'),
            disabled: value(user, 'disabled') === 'true' || value(user, 'disabled') === 'yes',
          });
        })
        .filter((card) => Boolean(card.id))
        .filter((card) => this.#matchesCardDate(card.creationDate, dateRange))
        .sort((left, right) => this.#cardSort(left, right));
    });
  }

  async #legacyDeleteOldUserManagerCards(connection, selected) {
    return this.#withConnection(connection, async (client) => {
      const deleted = [];
      const missing = [];
      for (const username of selected) {
        const count = await this.#removeAllByField(client, '/tool/user-manager/user', 'username', username);
        if (count) deleted.push(username); else missing.push(username);
      }
      return { deleted, missing };
    });
  }

  async #legacyListUserManagerTemplates(connection) {
    return this.#withConnection(connection, async (client) => {
      const [profiles, limitations, links, users] = await Promise.all([
        client.write('/tool/user-manager/profile/print'),
        client.write('/tool/user-manager/profile/limitation/print'),
        client.write('/tool/user-manager/profile/profile-limitation/print'),
        client.write('/tool/user-manager/user/print'),
      ]);
      const limitationByName = new Map(limitations.map((item) => [value(item, 'name'), item]));
      const linksByProfile = new Map();
      for (const link of links) {
        const profile = value(link, 'profile');
        if (!linksByProfile.has(profile)) linksByProfile.set(profile, []);
        linksByProfile.get(profile).push(link);
      }
      const assignedUsersByProfile = new Map();
      for (const user of users) {
        const profile = value(user, 'actual-profile');
        if (profile) assignedUsersByProfile.set(profile, (assignedUsersByProfile.get(profile) || 0) + 1);
      }
      return profiles.map((profile) => {
        const name = value(profile, 'name');
        const linkedLimitations = (linksByProfile.get(name) || []).map((link) => limitationByName.get(value(link, 'limitation'))).filter(Boolean);
        const limitation = linkedLimitations[0] || {};
        const startsAt = value(profile, 'starts-at', 'logon');
        return {
          id: value(profile, '.id'),
          name,
          displayName: value(profile, 'name-for-users') || name,
          price: value(profile, 'price', '0.00'),
          validity: this.#legacyValidity(value(profile, 'validity')),
          startsWhen: startsAt === 'logon' ? 'first-auth' : 'assigned',
          sharedUsers: value(profile, 'override-shared-users', 'off'),
          limitationNames: linkedLimitations.map((item) => value(item, 'name')),
          uptimeLimit: value(limitation, 'uptime-limit'),
          downloadLimit: value(limitation, 'download-limit'),
          uploadLimit: value(limitation, 'upload-limit'),
          assignedUsers: assignedUsersByProfile.get(name) || 0,
        };
      });
    });
  }

  async #legacyCreateUserManagerTemplate(connection, input) {
    const template = this.#validateUserManagerTemplate(input);
    return this.#withConnection(connection, async (client) => {
      const existing = await client.write('/tool/user-manager/profile/print', [`?name=${template.name}`]);
      if (existing.length) throw new RouterServiceError('A legacy User Manager template with this name already exists.', 409);
      const limitationName = `saba-${template.name}`.slice(0, 63);
      await client.write('/tool/user-manager/profile/limitation/add', this.#legacyTemplateLimitationWords(limitationName, template));
      try {
        await client.write('/tool/user-manager/profile/add', [
          `=name=${template.name}`,
          `=name-for-users=${template.displayName}`,
          `=price=${template.price}`,
          `=validity=${template.validity === 'unlimited' ? '0s' : template.validity}`,
          `=starts-at=${template.startsWhen === 'first-auth' ? 'logon' : 'creation'}`,
          `=override-shared-users=${template.sharedUsers}`,
          `=comment=${template.comment}`,
        ]);
        await client.write('/tool/user-manager/profile/profile-limitation/add', [
          `=profile=${template.name}`,
          `=limitation=${limitationName}`,
          '=from-time=0s',
          '=till-time=23h59m59s',
          '=weekdays=sunday,monday,tuesday,wednesday,thursday,friday,saturday',
        ]);
      } catch (error) {
        await this.#removeAllByField(client, '/tool/user-manager/profile/profile-limitation', 'profile', template.name).catch(() => {});
        await this.#removeAllByField(client, '/tool/user-manager/profile', 'name', template.name).catch(() => {});
        await this.#removeAllByField(client, '/tool/user-manager/profile/limitation', 'name', limitationName).catch(() => {});
        throw error;
      }
      return { name: template.name, limitationName, legacy: true };
    });
  }

  async #legacyDeleteUserManagerTemplate(connection, name) {
    const target = this.#validateUserManagerName(name, 'Template name');
    return this.#withConnection(connection, async (client) => {
      const [profiles, users, links] = await Promise.all([
        client.write('/tool/user-manager/profile/print', [`?name=${target}`]),
        client.write('/tool/user-manager/user/print', [`?actual-profile=${target}`]),
        client.write('/tool/user-manager/profile/profile-limitation/print', [`?profile=${target}`]),
      ]);
      if (!profiles.length) throw new RouterServiceError('Legacy User Manager template was not found.', 404);
      if (users.length) throw new RouterServiceError(`Template is active or assigned for ${users.length} legacy User Manager user(s) and cannot be deleted.`, 409);
      const limitationNames = links.map((link) => value(link, 'limitation')).filter(Boolean);
      for (const link of links) {
        const id = value(link, '.id');
        if (id) await client.write('/tool/user-manager/profile/profile-limitation/remove', [`=.id=${id}`]);
      }
      await this.#removeAllByField(client, '/tool/user-manager/profile', 'name', target);
      for (const limitationName of limitationNames) {
        const remainingLinks = await client.write('/tool/user-manager/profile/profile-limitation/print', [`?limitation=${limitationName}`]);
        if (!remainingLinks.length) await this.#removeAllByField(client, '/tool/user-manager/profile/limitation', 'name', limitationName);
      }
      return { name: target, legacy: true };
    });
  }


  async #legacyGenerateUserManagerUsers(connection, input) {
    const generation = this.#validateUserManagerGeneration(input);
    return this.#withConnection(connection, async (client) => {
      const [profiles, users] = await Promise.all([
        client.write('/tool/user-manager/profile/print', [`?name=${generation.template}`]),
        client.write('/tool/user-manager/user/print'),
      ]);
      if (!profiles.length) throw new RouterServiceError('Select an existing legacy User Manager template.', 400);
      const existing = new Set(users.map((user) => value(user, 'username') || value(user, 'name')).filter(Boolean));
      const usernames = this.#generationUsernames(generation, existing);
      const createdNames = [];
      const generated = [];
      try {
        for (const username of usernames) {
          const password = generation.samePassword ? username : generateNumericCode(generation.cardLength);
          await client.write('/tool/user-manager/user/add', [
            `=customer=${generation.customer}`,
            `=username=${username}`,
            `=password=${password}`,
            '=disabled=no',
            '=shared-users=1',
            `=first-name=${generation.routerFirstName}`,
            `=comment=${generation.routerComment}`,
          ]);
          createdNames.push(username);
          await client.write('/tool/user-manager/user/create-and-activate-profile', [
            `=user=${username}`,
            `=customer=${generation.customer}`,
            `=profile=${generation.template}`,
          ]);
          generated.push({ username, password, profile: generation.template, customer: generation.customer, comment: generation.comment });
        }
        return generated;
      } catch (error) {
        for (const username of createdNames) {
          await this.#removeAllByField(client, '/tool/user-manager/user', 'username', username).catch(() => {});
        }
        throw error;
      }
    });
  }

  async #legacyListUserManagerSessions(connection) {
    return this.#withConnection(connection, async (client) => {
      const sessions = await client.write('/tool/user-manager/session/print', ['=.proplist=.id,user,username,name,from-time,till-time,start-time,started,nas-port-id,nas-ip-address,uptime,download,upload,download-used,upload-used,active,status']);
      return sessions.map((item) => this.#legacySessionRecord(item)).sort((left, right) => this.#routerDate(left.started) - this.#routerDate(right.started));
    });
  }

  async #legacyUserManagerReport(connection) {
    return this.#withConnection(connection, async (client) => {
      const [sessions, users, profiles] = await Promise.all([
        client.write('/tool/user-manager/session/print'),
        client.write('/tool/user-manager/user/print'),
        client.write('/tool/user-manager/profile/print'),
      ]);
      const userByUsername = new Map(users.map((user) => [value(user, 'username') || value(user, 'name'), user]));
      const profileByName = new Map(profiles.map((profile) => [value(profile, 'name'), profile]));
      const earliestByUser = new Map();
      for (const rawSession of sessions) {
        const session = this.#legacySessionRecord(rawSession);
        if (!session.username || !session.started) continue;
        const previous = earliestByUser.get(session.username);
        if (!previous || this.#routerDate(session.started) < this.#routerDate(previous.started)) earliestByUser.set(session.username, session);
      }
      return [...earliestByUser.entries()].map(([username, session]) => {
        const user = userByUsername.get(username) || {};
        const profileName = value(user, 'actual-profile') || '—';
        const profile = profileByName.get(profileName) || {};
        return {
          firstLoginDate: session.started,
          username,
          price: value(profile, 'price', '0.00'),
          profile: profileName,
          nasPortId: session.nasPortId || '—',
        };
      }).sort((left, right) => this.#routerDate(left.firstLoginDate) - this.#routerDate(right.firstLoginDate));
    });
  }

  #cardComment(comment) {
    return String(comment || '').trim();
  }

  #cardFirstNameMarker(createdLocalDate = '') {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(createdLocalDate))
      ? String(createdLocalDate)
      : new Date().toISOString().slice(0, 10);
    return `${CARD_CREATION_MARKER}:${date}`;
  }

  #creationDateFromUser(user) {
    const nativeDate = this.#routerDateKey(value(user, 'creation-date')) || this.#routerDateKey(value(user, 'created')) || this.#routerDateKey(value(user, 'registration-date'));
    if (nativeDate) return nativeDate;
    const markerPattern = new RegExp(`(?:${CARD_CREATION_MARKER}|${LEGACY_CARD_CREATION_MARKER}):(\\d{4}-\\d{2}-\\d{2})`, 'i');
    const match = `${value(user, 'first-name')} ${value(user, 'comment')}`.match(markerPattern);
    return match ? match[1] : '';
  }

  #visibleCardComment(comment) {
    return String(comment || '')
      .replace(new RegExp(`(?:^|\\s*\\|\\s*)(?:${CARD_CREATION_MARKER}|${LEGACY_CARD_CREATION_MARKER}):\\d{4}-\\d{2}-\\d{2}`, 'ig'), '')
      .trim();
  }

  #cardRecord(card) {
    return { ...card, creationDate: card.creationDate || '', comment: this.#visibleCardComment(card.comment) };
  }

  #cardSort(left, right) {
    if (!left.creationDate && !right.creationDate) return left.username.localeCompare(right.username);
    if (!left.creationDate) return 1;
    if (!right.creationDate) return -1;
    return right.creationDate.localeCompare(left.creationDate) || left.username.localeCompare(right.username);
  }

  #validateOptionalDateRange(input) {
    const from = String(input?.from || '').trim();
    const to = String(input?.to || '').trim();
    if (!from && !to) return null;
    return this.#validateReportRange({ from, to });
  }

  #matchesCardDate(creationDate, range) {
    if (!range) return true;
    return Boolean(creationDate && creationDate >= range.from && creationDate <= range.to);
  }

  #validateCardNames(names) {
    if (!Array.isArray(names) || !names.length || names.length > 100) throw new RouterServiceError('Select between 1 and 100 User Manager cards to delete.', 400);
    const unique = [...new Set(names.map((name) => String(name || '').trim()))];
    if (unique.some((name) => !name || name.length > 64 || /[\r\n]/.test(name))) throw new RouterServiceError('One or more selected card names are invalid.', 400);
    return unique;
  }

  #legacySessionRecord(item) {
    const activeValue = value(item, 'active');
    const started = value(item, 'started') || value(item, 'from-time') || value(item, 'start-time') || value(item, 'start') || value(item, 'login-time');
    const ended = value(item, 'ended') || value(item, 'end-time') || value(item, 'stop-time') || value(item, 'till-time');
    return {
      id: value(item, '.id'),
      started,
      ended,
      username: value(item, 'user') || value(item, 'username') || value(item, 'name'),
      nasPortId: value(item, 'nas-port-id') || value(item, 'nas-port') || value(item, 'port'),
      nasIpAddress: value(item, 'nas-ip-address') || value(item, 'nas-address'),
      uptime: value(item, 'uptime') || value(item, 'uptime-used'),
      active: activeValue === 'true' || activeValue === 'yes',
      status: value(item, 'status') || (activeValue === 'true' || activeValue === 'yes' ? 'active' : 'closed'),
      download: value(item, 'download') || value(item, 'download-used'),
      upload: value(item, 'upload') || value(item, 'upload-used'),
    };
  }

  #legacyValidity(valueToParse) {
    const validity = String(valueToParse || '').trim();
    return validity === '0s' || validity === '0' ? 'unlimited' : validity || 'unlimited';
  }

  #legacyTemplateLimitationWords(name, template) {
    const words = [`=name=${name}`, `=comment=Managed by SABA legacy template ${template.name}`, '=transfer-limit=0B'];
    if (template.uptimeLimit !== '0') words.push(`=uptime-limit=${template.uptimeLimit}`);
    if (template.downloadLimitMb > 0) words.push(`=download-limit=${template.downloadLimitMb * 1024 * 1024}`);
    if (template.uploadLimitMb > 0) words.push(`=upload-limit=${template.uploadLimitMb * 1024 * 1024}`);
    return words;
  }

  #importScriptQuote(valueToQuote) {
    return `"${String(valueToQuote ?? '').replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$')}"`;
  }

  #fastImportCommandLines(user, batch, { legacy, marker }) {
    const username = this.#importScriptQuote(user.username);
    const password = this.#importScriptQuote(user.password);
    const profile = this.#importScriptQuote(batch.template);
    const customer = this.#importScriptQuote(batch.customer);
    const comment = this.#importScriptQuote(batch.routerComment);
    const firstName = this.#importScriptQuote(`${batch.routerFirstName} | ${marker}`);
    if (legacy) {
      return [
        `/tool user-manager user add customer=${customer} username=${username} password=${password} disabled=no shared-users=1 first-name=${firstName} comment=${comment}`,
        `/tool user-manager user create-and-activate-profile customer=${customer} profile=${profile} numbers=${username}`,
      ];
    }
    return [
      `/user-manager user add name=${username} password=${password} disabled=no first-name=${firstName} comment=${comment}`,
      `/user-manager user-profile add user=${username} profile=${profile}`,
    ];
  }

  #splitImportScripts(batch, { legacy, marker, maxSourceBytes }) {
    const limit = Number(maxSourceBytes) || (legacy ? ROUTEROS6_IMPORT_SCRIPT_BYTES : ROUTEROS7_IMPORT_SCRIPT_BYTES);
    const header = `# SABA fast User Manager import ${marker}`;
    const chunks = [];
    let lines = [header];
    let users = [];
    for (const user of batch.users) {
      const commandLines = this.#fastImportCommandLines(user, batch, { legacy, marker });
      const candidate = [...lines, ...commandLines].join('\n');
      if (byteLength(`${header}\n${commandLines.join('\n')}`, 'utf8') > limit) throw new RouterServiceError('A saved card cannot fit within the configured RouterOS script chunk size.', 400);
      if (users.length && byteLength(candidate, 'utf8') > limit) {
        chunks.push({ source: `${lines.join('\n')}\n`, users });
        lines = [header];
        users = [];
      }
      lines.push(...commandLines);
      users.push(user);
    }
    if (users.length) chunks.push({ source: `${lines.join('\n')}\n`, users });
    return chunks;
  }

  async #runRouterImportScript(client, source, { batchId, chunkIndex }) {
    const safeBatchId = String(batchId || 'batch').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'batch';
    const scriptName = `saba_um_${safeBatchId}_${Date.now().toString(36)}_${chunkIndex + 1}`.slice(0, 63);
    await client.write('/system/script/add', [`=name=${scriptName}`, `=source=${source}`, '=policy=read,write,policy,test']);
    const scripts = await client.write('/system/script/print', [`?name=${scriptName}`, '=.proplist=.id,name']);
    const scriptId = value(scripts[0], '.id');
    if (!scriptId) throw new RouterServiceError(`RouterOS did not return the temporary import-script identifier for chunk ${chunkIndex + 1}.`);
    try {
      await client.write('/system/script/run', [`=.id=${scriptId}`]);
    } finally {
      await client.write('/system/script/remove', [`=.id=${scriptId}`]).catch(() => {});
    }
  }

  async #importUserManagerUsersByScript(client, batch, { legacy, batchId, maxSourceBytes, onProgress } = {}) {
    const profilePath = legacy ? '/tool/user-manager/profile/print' : '/user-manager/profile/print';
    const userPath = legacy ? '/tool/user-manager/user/print' : '/user-manager/user/print';
    const [profiles, existingUsers] = await Promise.all([
      client.write(profilePath, [`?name=${batch.template}`, '=.proplist=name']),
      client.write(      userPath, [legacy ? '=.proplist=username,comment,first-name' : '=.proplist=name,comment,first-name']),
    ]);
    if (!profiles.length) throw new RouterServiceError(`The selected ${legacy ? 'legacy ' : ''}User Manager profile no longer exists. Sync profiles and choose another profile before importing.`, 400);
    const markerId = String(batchId || crypto.randomUUID()).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 40);
    const marker = `${IMPORT_MARKER}:${markerId}`;
    const legacyMarker = `${LEGACY_IMPORT_MARKER}:${markerId}`;
    const existingByName = new Map(existingUsers.map((user) => [legacy ? value(user, 'username') || value(user, 'name') : value(user, 'name'), user]));
    const alreadyImported = [];
    const pendingUsers = [];
    for (const user of batch.users) {
      const existing = existingByName.get(user.username);
      if (!existing) { pendingUsers.push(user); continue; }
      if (`${value(existing, 'first-name')} ${value(existing, 'comment')}`.includes(marker) || `${value(existing, 'first-name')} ${value(existing, 'comment')}`.includes(legacyMarker)) alreadyImported.push(user); else throw new RouterServiceError(`Card number ${user.username} already exists in User Manager and is not part of this saved batch.`, 409);
    }
    const chunks = this.#splitImportScripts({ ...batch, users: pendingUsers }, { legacy, marker, maxSourceBytes });
    let completedUsers = alreadyImported.length;
    for (let index = 0; index < chunks.length; index += 1) {
      await onProgress?.({ phase: 'running', currentChunk: index + 1, completedChunks: index, totalChunks: chunks.length, completedUsers, totalUsers: batch.users.length });
      await this.#runRouterImportScript(client, chunks[index].source, { batchId, chunkIndex: index });
      completedUsers += chunks[index].users.length;
      await onProgress?.({ phase: 'running', currentChunk: null, completedChunks: index + 1, totalChunks: chunks.length, completedUsers, totalUsers: batch.users.length });
    }
    await onProgress?.({ phase: 'completed', currentChunk: null, completedChunks: chunks.length, totalChunks: chunks.length, completedUsers: batch.users.length, totalUsers: batch.users.length });
    return legacy ? { imported: batch.users.length, legacy: true } : { imported: batch.users.length };
  }

  #importScriptByteLimit(connection, legacy) {
    if (!legacy) return ROUTEROS7_IMPORT_SCRIPT_BYTES;
    const boardName = String(connection?.router?.boardName || connection?.router?.board || '').toUpperCase();
    return boardName.startsWith('RB1100') ? ROUTEROS6_RB1100_IMPORT_SCRIPT_BYTES : ROUTEROS6_IMPORT_SCRIPT_BYTES;
  }

  #bulkImportConcurrency() {
    const configured = Number(Deno.env.get('ROUTER_BULK_IMPORT_CONCURRENCY') || DEFAULT_BULK_IMPORT_CONCURRENCY);
    if (!Number.isFinite(configured)) return DEFAULT_BULK_IMPORT_CONCURRENCY;
    return Math.max(1, Math.min(MAX_BULK_IMPORT_CONCURRENCY, Math.floor(configured)));
  }

  async #runBounded(items, worker) {
    const concurrency = Math.min(this.#bulkImportConcurrency(), items.length);
    let nextIndex = 0;
    let failure = null;
    const runWorker = async () => {
      while (!failure) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= items.length) return;
        try {
          await worker(items[index], index);
        } catch (error) {
          failure = error;
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, runWorker));
    if (failure) throw failure;
  }

  async #writeWithCompatibilityFallback(client, command, primaryWords, fallbackWords) {
    try {
      return await client.write(command, primaryWords);
    } catch (error) {
      if (!/unknown parameter/i.test(String(error?.message || error)) || !fallbackWords?.length) throw error;
      return client.write(command, fallbackWords);
    }
  }

  #validateUserManagerName(rawName, label) {
    const name = String(rawName || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(name)) {
      throw new RouterServiceError(`${label} must use 1–63 letters, numbers, dots, dashes, or underscores and begin with a letter or number.`, 400);
    }
    return name;
  }

  #validateUserManagerImport(input) {
    const template = this.#validateUserManagerName(input.template ?? input.profile, 'Template');
    const comment = String(input.comment || '').trim().slice(0, 120);
    const customer = String(input.customer || 'admin').trim().slice(0, 63) || 'admin';
    if (!Array.isArray(input.users) || !input.users.length || input.users.length > 2000) throw new RouterServiceError('Choose a saved batch containing 1 to 2,000 cards.', 400);
    const usernames = new Set();
    const users = input.users.map((user) => {
      const username = this.#validateUserManagerName(user?.username, 'Card number');
      const password = String(user?.password ?? '').trim();
      if (password && !/^[^\s]{4,128}$/.test(password)) throw new RouterServiceError('Each non-empty card password must be 4–128 non-space characters.', 400);
      if (usernames.has(username)) throw new RouterServiceError(`Saved batch contains duplicate card number ${username}.`, 400);
      usernames.add(username);
      return { username, password };
    });
    return { template, comment, customer, users, routerComment: this.#cardComment(comment), routerFirstName: this.#cardFirstNameMarker(input.createdLocalDate) };
  }

  #validateUserManagerGeneration(input) {
    const count = numeric(input.count);
    const template = this.#validateUserManagerName(input.template, 'Template');
    const comment = String(input.comment || '').trim().slice(0, 120);
    const customer = String(input.customer || 'admin').trim().slice(0, 63) || 'admin';
    const numberMode = String(input.numberMode || 'sequential').trim();
    const cardLength = numeric(input.cardLength, 8);
    const prefix = String(input.prefix || '').trim();
    const startNumber = String(input.startNumber ?? '1').trim();
    const samePassword = input.samePassword === true || input.samePassword === 'true';
    if (!Number.isInteger(count) || count < 1 || count > 2000) throw new RouterServiceError('User Manager generation count must be an integer between 1 and 2,000.', 400);
    if (!['sequential', 'random'].includes(numberMode)) throw new RouterServiceError('Card-number mode must be sequential or random.', 400);
    if (!Number.isInteger(cardLength) || cardLength < 4 || cardLength > 16) throw new RouterServiceError('Card-number length must be an integer between 4 and 16.', 400);
    if (numberMode === 'sequential') sequentialNumericCodes({ prefix, length: cardLength, count, startNumber });
    return { count, template, comment, customer, numberMode, cardLength, prefix, startNumber, samePassword, routerComment: this.#cardComment(comment), routerFirstName: this.#cardFirstNameMarker() };
  }

  #generationUsernames(generation, existing) {
    if (generation.numberMode === 'sequential') {
      const planned = sequentialNumericCodes({ prefix: generation.prefix, length: generation.cardLength, count: generation.count, startNumber: generation.startNumber });
      const duplicate = planned.find((username) => existing.has(username));
      if (duplicate) throw new RouterServiceError(`Card number ${duplicate} already exists in User Manager. Change the start value or remove the duplicate before generating.`, 409);
      return planned;
    }
    const generated = new Set();
    const maxAttempts = generation.count * 30;
    let attempts = 0;
    while (generated.size < generation.count && attempts < maxAttempts) {
      attempts += 1;
      const username = generateNumericCode(generation.cardLength);
      if (!existing.has(username)) generated.add(username);
    }
    if (generated.size !== generation.count) throw new RouterServiceError('Could not create enough unique random numeric card numbers. Increase the card length and try again.', 409);
    return [...generated];
  }

  #validateUserManagerTemplate(input) {
    const name = this.#validateUserManagerName(input.name, 'Template name');
    const displayName = String(input.displayName || name).trim().slice(0, 128) || name;
    const priceNumber = Number(input.price ?? 0);
    const validity = String(input.validity || 'unlimited').trim();
    const startsWhen = String(input.startsWhen || 'first-auth').trim();
    const sharedUsers = String(input.sharedUsers ?? '1').trim();
    const uptimeLimit = String(input.uptimeLimit || '0').trim();
    const downloadLimitMb = numeric(input.downloadLimitMb, 0);
    const uploadLimitMb = numeric(input.uploadLimitMb, 0);
    const comment = String(input.comment || '').trim().slice(0, 160);
    if (!Number.isFinite(priceNumber) || priceNumber < 0 || priceNumber > 1000000) throw new RouterServiceError('Price must be a number from 0 to 1,000,000.', 400);
    if (!/^(unlimited|\d+[smhdw])$/i.test(validity)) throw new RouterServiceError('Validity must be unlimited or a RouterOS duration such as 1d, 12h, or 30d.', 400);
    if (!['assigned', 'first-auth'].includes(startsWhen)) throw new RouterServiceError('Starts when must be assigned or first-auth.', 400);
    if (!(sharedUsers === 'off' || sharedUsers === 'unlimited' || (/^\d+$/.test(sharedUsers) && Number(sharedUsers) >= 1 && Number(sharedUsers) <= 1000))) throw new RouterServiceError('Shared users must be off, unlimited, or an integer from 1 to 1000.', 400);
    if (!(uptimeLimit === '0' || /^\d+[smhdw]$/i.test(uptimeLimit))) throw new RouterServiceError('Uptime limit must be unlimited or a RouterOS duration such as 1h or 1d.', 400);
    if (!Number.isInteger(downloadLimitMb) || downloadLimitMb < 0 || downloadLimitMb > 1000000 || !Number.isInteger(uploadLimitMb) || uploadLimitMb < 0 || uploadLimitMb > 1000000) throw new RouterServiceError('Traffic limits must be whole megabytes between 0 and 1,000,000.', 400);
    return { name, displayName, price: priceNumber.toFixed(2), validity, startsWhen, sharedUsers, uptimeLimit, downloadLimitMb, uploadLimitMb, comment };
  }

  #templateLimitationWords(name, template) {
    const words = [`=name=${name}`, `=comment=Managed by SABA template ${template.name}`];
    if (template.uptimeLimit !== '0') words.push(`=uptime-limit=${template.uptimeLimit}`);
    if (template.downloadLimitMb > 0) words.push(`=download-limit=${template.downloadLimitMb * 1024 * 1024}`);
    if (template.uploadLimitMb > 0) words.push(`=upload-limit=${template.uploadLimitMb * 1024 * 1024}`);
    return words;
  }

  #userProfileMap(assignments) {
    const rank = (state) => (state === 'running active' ? 3 : state === 'running' ? 2 : 1);
    const selected = new Map();
    for (const assignment of assignments) {
      const username = value(assignment, 'user');
      const profile = value(assignment, 'profile');
      if (!username || !profile) continue;
      const candidate = { profile, state: value(assignment, 'state'), end: value(assignment, 'end-time') };
      const current = selected.get(username);
      if (!current || rank(candidate.state) > rank(current.state) || (rank(candidate.state) === rank(current.state) && this.#routerDate(candidate.end) > this.#routerDate(current.end))) selected.set(username, candidate);
    }
    return new Map([...selected.entries()].map(([username, assignment]) => [username, assignment.profile]));
  }

  #validateReportRange(input) {
    const from = String(input?.from || '').trim();
    const to = String(input?.to || '').trim();
    const validDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T00:00:00Z`));
    if (!validDate(from) || !validDate(to)) throw new RouterServiceError('Choose a valid report start and end date.', 400);
    if (from > to) throw new RouterServiceError('The report start date must be on or before the end date.', 400);
    return { from, to };
  }

  #isSessionWithinRange(started, range) {
    const date = this.#routerDateKey(started);
    return Boolean(date && date >= range.from && date <= range.to);
  }

  #routerDateKey(valueToParse) {
    const raw = String(valueToParse || '').trim();
    const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) return isoMatch[1];
    const legacyMatch = raw.match(/^([a-z]{3})\/(\d{1,2})\/(\d{4})/i);
    if (legacyMatch) {
      const months = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
      const month = months[legacyMatch[1].toLowerCase()];
      if (month) return `${legacyMatch[3]}-${month}-${legacyMatch[2].padStart(2, '0')}`;
    }
    const timestamp = Date.parse(raw);
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : '';
  }

  #routerDate(valueToParse) {
    const raw = String(valueToParse || '').trim();
    const timestamp = Date.parse(raw);
    if (Number.isFinite(timestamp)) return timestamp;
    const match = raw.match(/^([a-z]{3})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}:\d{2}:\d{2})$/i);
    if (match) {
      const [, month, day, year, time] = match;
      const routerTimestamp = Date.parse(`${month} ${day}, ${year} ${time} UTC`);
      if (Number.isFinite(routerTimestamp)) return routerTimestamp;
    }
    return Number.MAX_SAFE_INTEGER;
  }

  #requiredMac(macAddress) {
    const mac = String(macAddress || '').trim();
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(mac)) {
      throw new RouterServiceError('A valid MAC address is required.', 400);
    }
    return mac;
  }

  #validateVoucher(input) {
    const username = String(input.username || '').trim();
    const password = String(input.password || '');
    const profile = String(input.profile || '').trim();
    const limitUptime = String(input.limitUptime || '0').trim();
    const comment = String(input.comment || '').trim();
    const limitBytesGb = numeric(input.limitBytesGb, 0);
    if (!username || username.length > 64 || !password || password.length > 128 || !profile || limitBytesGb < 0 || !Number.isInteger(limitBytesGb)) {
      throw new RouterServiceError('Enter a valid username, password, profile, uptime, and non-negative quota.', 400);
    }
    return { username, password, profile, limitUptime, comment, limitBytesGb };
  }

  #voucherWords(voucher) {
    const words = [
      '=server=all',
      `=name=${voucher.username}`,
      `=password=${voucher.password}`,
      '=disabled=no',
      `=limit-uptime=${voucher.limitUptime === '0' ? '' : voucher.limitUptime}`,
      `=profile=${voucher.profile}`,
      `=comment=${voucher.comment}`,
    ];
    if (voucher.limitBytesGb > 0) words.push(`=limit-bytes-total=${voucher.limitBytesGb * GIB}`);
    return words;
  }

  async #activeUsers(client, activeRows) {
    const leases = await client.write('/ip/dhcp-server/lease/print');
    const hostnameByMac = new Map(leases.map((lease) => [value(lease, 'mac-address'), value(lease, 'host-name')]));
    return activeRows.map((item) => ({
      id: value(item, '.id'),
      user: value(item, 'user'),
      server: value(item, 'server'),
      address: value(item, 'address'),
      mac: value(item, 'mac-address'),
      loginBy: value(item, 'login-by'),
      uptime: value(item, 'uptime'),
      idleTime: value(item, 'idle-time'),
      host: hostnameByMac.get(value(item, 'mac-address')) || value(item, 'comment'),
      bytesIn: value(item, 'bytes-in'),
      bytesOut: value(item, 'bytes-out'),
      comment: value(item, 'comment'),
    }));
  }

  async #removeByField(connection, menu, field, rawValue, label) {
    const target = String(rawValue || '').trim();
    if (!target) throw new RouterServiceError(`${label} identifier is required.`, 400);
    return this.#withConnection(connection, async (client) => {
      const removed = await this.#removeAllByField(client, menu, field, target);
      if (!removed) throw new RouterServiceError(`${label} was not found.`, 404);
      return { name: target };
    });
  }

  async #removeAllByField(client, menu, field, target) {
    const items = await client.write(`${menu}/print`, [`?${field}=${target}`]);
    for (const item of items) {
      const id = value(item, '.id');
      if (id) await client.write(`${menu}/remove`, [`=.id=${id}`]);
    }
    return items.length;
  }

  async #withConnection(connection, callback) {
    const client = await this.clientFactory({
      host: connection.host,
      user: connection.username,
      password: connection.password,
      port: Number(connection.port) || 8728,
      tls: connection.tls ? { rejectUnauthorized: false } : undefined,
    });
    try {
      return await callback(client);
    } catch (error) {
      if (error instanceof RouterServiceError) throw error;
      const details = typeof (error as Error).message === 'string' ? (error as Error).message : String(error || 'Unknown RouterOS error');
      const missingUserManager = /no such command|bad command name|input does not match/i.test(details) && details.includes('user-manager');
      const message = missingUserManager
        ? 'User Manager is unavailable on this router. Install and enable the RouterOS User Manager package, then use a RouterOS API account with User Manager permissions.'
        : `RouterOS request failed: ${details.replace(/password=[^\s,]+/gi, 'password=***')}`;
      throw new RouterServiceError(message);
    } finally {
      try {
        client.close();
      } catch {
        // The connection might not have completed; closing remains best-effort.
      }
    }
  }
}
