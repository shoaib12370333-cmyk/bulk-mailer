// A small pretend mail server for tests: it accepts one login and keeps what it receives.
// Nothing leaves this computer.
import net from 'node:net';

export const TEST_LOGIN = { user: 'shop@example.test', pass: 'pretend-server-only' };

export async function fakeSmtp({ port = 0, reject = [] } = {}) {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let data = null;
    let mail = null;
    let waiting = '';
    let user = '';
    let signedIn = false;

    const reply = (line) => socket.write(`${line}\r\n`);
    const decode = (text) => Buffer.from(text, 'base64').toString('utf8');
    const address = (line) => line.match(/<(.*?)>/)?.[1] ?? '';
    const check = (name, pass) => {
      signedIn = name === TEST_LOGIN.user && pass === TEST_LOGIN.pass;
      reply(signedIn ? '235 2.7.0 Accepted' : '535 5.7.8 Bad credentials');
    };
    const plain = (text) => {
      const [, name, pass] = decode(text).split('\0');
      check(name, pass);
    };

    function handle(line) {
      if (data !== null) {
        if (line !== '.') {
          data += `${line.replace(/^\./, '')}\n`;
          return;
        }
        messages.push({ ...mail, data });
        data = null;
        return reply('250 OK');
      }
      if (waiting === 'plain') { waiting = ''; return plain(line); }
      if (waiting === 'user') { user = decode(line); waiting = 'pass'; return reply('334 UGFzc3dvcmQ6'); }
      if (waiting === 'pass') { waiting = ''; return check(user, decode(line)); }

      const command = line.toUpperCase();
      if (command.startsWith('EHLO')) { reply('250-fake'); return reply('250 AUTH PLAIN LOGIN'); }
      if (command.startsWith('AUTH PLAIN')) {
        if (line.length > 11) return plain(line.slice(11));
        waiting = 'plain';
        return reply('334 ');
      }
      if (command.startsWith('AUTH LOGIN')) { waiting = 'user'; return reply('334 VXNlcm5hbWU6'); }
      if (command.startsWith('MAIL FROM')) {
        if (!signedIn) return reply('530 Sign in first');
        mail = { from: address(line), to: [] };
        return reply('250 OK');
      }
      if (command.startsWith('RCPT TO')) {
        if (reject.includes(address(line))) return reply('550 5.1.1 No such user');
        mail.to.push(address(line));
        return reply('250 OK');
      }
      if (command === 'DATA') { data = ''; return reply('354 Go ahead'); }
      if (command === 'QUIT') { reply('221 Bye'); return socket.end(); }
      return reply('250 OK');
    }

    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let at = buffer.indexOf('\r\n'); at >= 0; at = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        handle(line);
      }
    });
    socket.on('error', () => {});
    reply('220 fake ESMTP');
  });
  await new Promise((resolve, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { port: server.address().port, messages, close: () => server.close() };
}
