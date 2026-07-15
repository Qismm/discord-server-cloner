const sleep = (ms, isCancelled) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  if (isCancelled) {
    const check = setInterval(() => {
      if (isCancelled()) { clearTimeout(t); clearInterval(check); reject(new Error('CANCELLED')); }
    }, 100);
    // Also clear the interval when sleep naturally ends
    setTimeout(() => clearInterval(check), ms + 50);
  }
});

// Safe delete with retry on rate limit
async function safeDelete(fn, label, log, isCancelled) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (isCancelled && isCancelled()) throw new Error('CANCELLED');
    try {
      await fn();
      return;
    } catch (err) {
      if (err.message === 'CANCELLED') throw err;
      if (err.code === 429 || (err.message && err.message.includes('rate'))) {
        const wait = (attempt + 1) * 2000;
        log(`  ⏳ Rate limited, waiting ${wait/1000}s...`);
        await sleep(wait, isCancelled);
      } else {
        return;
      }
    }
  }
}

// Safe create with retry on rate limit
async function safeCreate(fn, label, log, isCancelled) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (isCancelled && isCancelled()) throw new Error('CANCELLED');
    try {
      return await fn();
    } catch (err) {
      if (err.message === 'CANCELLED') throw err;
      if (err.code === 429 || (err.message && err.message.includes('rate'))) {
        const wait = (attempt + 1) * 2000;
        log(`  ⏳ Rate limited on ${label}, waiting ${wait/1000}s...`);
        await sleep(wait, isCancelled);
      } else {
        log(`  ⚠️ Failed ${label}: ${err.message}`);
        return null;
      }
    }
  }
  return null;
}

// Helper: convert Eris Collection or object to array safely
function toArray(collection) {
  if (!collection) return [];
  if (typeof collection.map === 'function') return collection.map(r => r);
  if (typeof collection === 'object') return Object.values(collection);
  return [];
}

async function cloneServerSettings(sourceGuild, targetGuild, client, log) {
  log('⚙️ Cloning server settings...');
  try {
    await client.editGuild(targetGuild.id, {
      name: `[DPLUG Clone] ${sourceGuild.name}`,
      defaultMessageNotifications: sourceGuild.defaultMessageNotifications,
      explicitContentFilter: sourceGuild.explicitContentFilter,
      verificationLevel: sourceGuild.verificationLevel,
    });
    log('  ✅ Server settings applied');
    try {
      await client.createChannel(targetGuild.id, '.gg/dplug', 2, { position: 0 });
      log('  ✅ Created voice channel: .gg/dplug');
    } catch (err) {
      log(`  ⚠️ Failed to create .gg/dplug channel: ${err.message}`);
    }
  } catch (err) {
    log(`  ⚠️ Failed settings: ${err.message}`);
  }
}

async function cloneRoles(sourceGuild, targetGuild, client, log, isCancelled = () => false) {
  log('🎭 Cloning roles...');

  const existingRoles = toArray(targetGuild.roles)
    .filter(r => r && r.id !== targetGuild.id && !r.managed)
    .sort((a, b) => b.position - a.position);

  log(`  🗑️ Deleting ${existingRoles.length} existing roles...`);
  for (const role of existingRoles) {
    try {
      if (isCancelled()) throw new Error('CANCELLED');
      await client.deleteRole(targetGuild.id, role.id);
      await sleep(600, isCancelled);
    } catch (err) {
      // Skip roles that cannot be deleted (booster, bot roles, etc)
      log(`  ⏭️ Skipped undeletable role: ${role.name}`);
    }
  }

  const sourceRoles = toArray(sourceGuild.roles)
    .filter(r => r && r.id !== sourceGuild.id && !r.managed)
    .sort((a, b) => a.position - b.position);

  log(`  ➕ Creating ${sourceRoles.length} roles...`);
  log(`__TOTAL_ROLES__:${sourceRoles.length}`);
  const roleMap = new Map();

  for (const role of sourceRoles) {
    const newRole = await safeCreate(() => client.createRole(targetGuild.id, {
      name: role.name,
      color: role.color,
      hoist: role.hoist,
      permissions: role.permissions,
      mentionable: role.mentionable,
    }), `role "${role.name}"`, log, isCancelled);

    if (newRole) {
      roleMap.set(role.id, newRole);
      log(`  ✅ Role: ${role.name}`);
    }
    await sleep(600, isCancelled);
  }

  return roleMap;
}

async function cloneChannels(sourceGuild, targetGuild, client, roleMap, log, isCancelled = () => false) {
  log('📁 Cloning channels...');

  const existingChannels = toArray(targetGuild.channels).filter(c => c);
  log(`  🗑️ Deleting ${existingChannels.length} existing channels...`);
  for (const ch of existingChannels) {
    if (isCancelled()) throw new Error('CANCELLED');
    await safeDelete(() => client.deleteChannel(ch.id), ch.name, log, isCancelled);
    await sleep(500, isCancelled);
  }

  const channelMap = new Map();

  const remapOverwrites = (permissionOverwrites) => {
    if (!permissionOverwrites) return [];
    return toArray(permissionOverwrites).filter(ow => ow).map(ow => ({
      id: ow.type === 'role' ? (roleMap.get(ow.id)?.id ?? targetGuild.id) : ow.id,
      type: ow.type,
      allow: ow.allow,
      deny: ow.deny,
    }));
  };

  // 1. Categories first
  const categories = toArray(sourceGuild.channels)
    .filter(c => c && c.type === 4)
    .sort((a, b) => a.position - b.position);

  log(`  ➕ Creating ${categories.length} categories...`);
  log(`__TOTAL_CATS__:${categories.length}`);
  for (const cat of categories) {
    if (isCancelled()) throw new Error('CANCELLED');
    const newCat = await safeCreate(() => client.createChannel(targetGuild.id, cat.name, 4, {
      permissionOverwrites: remapOverwrites(cat.permissionOverwrites),
    }), `category "${cat.name}"`, log, isCancelled);

    if (newCat) {
      channelMap.set(cat.id, newCat);
      log(`  📂 Category: ${cat.name}`);
    }
    await sleep(500, isCancelled);
  }

  // 2. Text and voice channels
  const channels = toArray(sourceGuild.channels)
    .filter(c => c && c.type !== 4)
    .sort((a, b) => a.position - b.position);

  log(`  ➕ Creating ${channels.length} channels...`);
  log(`__TOTAL_CHANNELS__:${channels.length}`);
  for (const ch of channels) {
    const parentID = ch.parentID ? channelMap.get(ch.parentID)?.id : undefined;
    const baseOptions = {
      permissionOverwrites: remapOverwrites(ch.permissionOverwrites),
      parentID: parentID || undefined,
    };

    let newCh = null;
    if (ch.type === 0 || ch.type === 5) {
      if (isCancelled()) throw new Error('CANCELLED');
      newCh = await safeCreate(() => client.createChannel(targetGuild.id, ch.name, ch.type, {
        ...baseOptions,
        topic: ch.topic || undefined,
        nsfw: ch.nsfw || false,
        rateLimitPerUser: ch.rateLimitPerUser || 0,
      }), `#${ch.name}`, log, isCancelled);
      if (newCh) log(`  💬 Text: #${ch.name}`);
    } else if (ch.type === 2 || ch.type === 13) {
      newCh = await safeCreate(() => client.createChannel(targetGuild.id, ch.name, ch.type, {
        ...baseOptions,
        bitrate: Math.min(ch.bitrate || 64000, 96000),
        userLimit: ch.userLimit || 0,
      }), ch.name, log, isCancelled);
      if (newCh) log(`  🔊 Voice: ${ch.name}`);
    } else {
      newCh = await safeCreate(() => client.createChannel(targetGuild.id, ch.name, ch.type, baseOptions), ch.name, log, isCancelled);
      if (newCh) log(`  📄 Channel: ${ch.name}`);
    }

    if (newCh) channelMap.set(ch.id, newCh);
    await sleep(500, isCancelled);
  }

  return channelMap;
}

async function cloneMessages(sourceGuild, channelMap, client, limit, log) {
  log(`💬 Cloning messages (up to ${limit} per channel)...`);

  for (const [sourceId, targetChannel] of channelMap) {
    if (!targetChannel || targetChannel.type !== 0) continue;
    const sourceChannel = sourceGuild.channels.get(sourceId);
    if (!sourceChannel || sourceChannel.type !== 0) continue;

    try {
      const messages = await client.getMessages(sourceChannel.id, { limit: Math.min(limit, 100) });
      const sorted = [...messages].reverse();
      if (!sorted.length) continue;

      const webhook = await client.createChannelWebhook(targetChannel.id, { name: 'CloneBot' });
      for (const msg of sorted) {
        if (!msg.content && !msg.embeds?.length) continue;
        try {
          await client.executeWebhook(webhook.id, webhook.token, {
            content: msg.content || undefined,
            username: msg.author.username,
            avatarURL: msg.author.avatarURL || undefined,
            embeds: msg.embeds || [],
          });
          await sleep(600);
        } catch (_) {}
      }
      await client.deleteWebhook(webhook.id).catch(() => {});
      log(`  ✅ Messages cloned: #${sourceChannel.name}`);
    } catch (err) {
      log(`  ⚠️ Skipped #${sourceChannel?.name}: ${err.message}`);
    }
    await sleep(1000);
  }
}

async function cloneEmojis(sourceGuild, targetGuild, client, log, isCancelled = () => false) {
  log('😀 Cloning emojis...');
  const allEmojis = toArray(sourceGuild.emojis).filter(e => e);
  log(`__TOTAL_EMOJIS__:${allEmojis.length}`);
  for (const emoji of allEmojis) {
    try {
      const url = `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? 'gif' : 'png'}`;
      const res = await fetch(url);
      const buf = Buffer.from(await res.arrayBuffer());
      const b64 = `data:image/${emoji.animated ? 'gif' : 'png'};base64,${buf.toString('base64')}`;
      if (isCancelled()) throw new Error('CANCELLED');
      await safeCreate(() => client.createGuildEmoji(targetGuild.id, { name: emoji.name, image: b64 }), `emoji ${emoji.name}`, log, isCancelled);
      log(`  ✅ Emoji: :${emoji.name}:`);
      await sleep(600, isCancelled);
    } catch (err) {
      log(`  ⚠️ Failed emoji "${emoji.name}": ${err.message}`);
    }
  }
}

module.exports = { cloneRoles, cloneChannels, cloneMessages, cloneServerSettings, cloneEmojis, sleep };