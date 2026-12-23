import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { aiSettings } from '@/ai/settings';
import { today } from '@/domain/dates';
import { daysSinceBackup } from '@/platform/startup';
import { goalViews } from '@/repos/goals';
import { healthReport } from '@/repos/health';
import { accountBalances, netWorth } from '@/repos/reports';
import { listMembers, SETTINGS } from '@/repos/setup';
import { captureSettings, pendingCount } from '@/repos/sms-inbox';
import { listPeers } from '@/sync/family-sync';
import { useAppearance } from '@/ui/appearance';
import { BrandMark } from '@/ui/brand';
import { Icon, Money } from '@/ui/components';
import { useQuery } from '@/ui/data';
import { ListGroup, ListRow, Pressable } from '@/ui/kit';
import { enter } from '@/ui/motion';
import { BAND_LABEL, useHealthColor } from '@/ui/score-ring';
import { useTabBarInset } from '@/ui/tab-bar';
import { useTokens } from '@/ui/theme';
import { alpha, layout, radius, space, type } from '@/ui/tokens';

const go = (href: Href) => () => router.push(href);

export default function More() {
  const bottomInset = useTabBarInset();
  const p = useTokens();
  const appearance = useAppearance();
  const familyName = useQuery((s) => s.getFamilySetting(SETTINGS.familyName, 'Family'));
  const members = useQuery(listMembers);
  const peers = useQuery(listPeers);
  const backupDays = useQuery(daysSinceBackup);
  const sms = useQuery((s) => ({ on: captureSettings(s).enabled, pending: pendingCount(s) }));
  const ai = useQuery(aiSettings);
  const health = useQuery((s) => healthReport(s, today()));
  const worth = useQuery((s) => netWorth(accountBalances(s)));
  const activeGoals = useQuery((s) => goalViews(s, today()).filter((v) => v.plan.status !== 'achieved').length);
  const healthColor = useHealthColor();

  const backupStale = backupDays === null || backupDays > 30;

  return (
    <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]} style={{ backgroundColor: p.bg }}>
      {/* Family */}
      <Animated.View entering={enter(0)}>
        <Pressable
          onPress={go('/settings/family')}
          scaleTo={0.98}
          style={[styles.family, { backgroundColor: p.surface, borderColor: p.hairline }]}
          accessibilityLabel={`${familyName}, ${members.length} members. Manage family`}
        >
          <View style={styles.familyTop}>
            <BrandMark size={44} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[type.headline, { color: p.ink }]} numberOfLines={1}>
                {familyName}
              </Text>
              <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={1}>
                {peers.length ? `Synced with ${peers.map((x) => x.name).join(', ')}` : 'On this phone only'}
              </Text>
            </View>
            <Icon name="chevron-right" size={22} color={p.inkMuted} />
          </View>
          <View style={styles.members}>
            {members.map((m) => (
              <View key={m.id} style={[styles.member, { backgroundColor: p.mode === 'dark' ? p.raised : p.sunken }]}>
                <Text style={{ fontSize: 15 }}>{m.emoji}</Text>
                <Text style={[type.label, { color: p.ink }]}>{m.name}</Text>
              </View>
            ))}
          </View>
        </Pressable>
      </Animated.View>

      {/* Plan & grow: a bento of tools, with a live figure where it is cheap to show */}
      <Animated.View entering={enter(1)} style={{ gap: space.md }}>
        <Text style={[type.overline, styles.groupTitle, { color: p.inkMuted }]} accessibilityRole="header">
          PLAN & GROW
        </Text>
        <View style={styles.bento}>
          <Tile
            icon="heart-pulse"
            title="Health"
            href="/health"
            figure={health.score !== null ? <Text style={[type.stat, { color: healthColor(health.band) }]}>{health.score}</Text> : undefined}
            caption={health.score !== null ? BAND_LABEL[health.band!] : 'Your money score'}
          />
          <Tile
            icon="chart-areaspline"
            title="Net worth"
            href="/networth"
            figure={<Money value={worth} compact style={[type.stat, { color: p.ink }]} />}
            caption="Investments & returns"
          />
          <Tile
            icon="flag-checkered"
            title="Goals"
            href="/goals"
            figure={activeGoals ? <Text style={[type.stat, { color: p.ink }]}>{activeGoals}</Text> : undefined}
            caption={activeGoals ? (activeGoals === 1 ? 'goal in progress' : 'goals in progress') : 'House, education, retirement'}
          />
          <Tile icon="chart-timeline-variant" title="Forecast" href="/forecast" caption="Month-end balance, safe to spend" />
          <Tile icon="lightbulb-on-outline" title="Insights" href="/insights" caption="Month in review, habits" />
          <Tile icon="file-percent-outline" title="Tax helper" href="/tax" caption="Old vs new, 80C, 80D, NPS" />
          <Tile icon="shield-account-outline" title="Insurance" href="/insurance" caption="Is your cover enough?" />
          <Tile icon="bank-minus" title="Debt planner" href="/debts" caption="Payoff date, prepayments" />
          <Tile icon="calculator-variant-outline" title="Calculators" href="/calculators" caption="SIP, FD, PPF, EMI, FIRE and more" wide />
        </View>
      </Animated.View>

      <Animated.View entering={enter(2)}>
        <ListGroup title="Money setup">
          <ListRow icon="bank-outline" title="Accounts" description="Bank, cash, cards, wallets" onPress={go('/accounts')} />
          <ListRow icon="shape-outline" title="Categories" description="Rename, recolor or add your own" onPress={go('/categories')} />
          <ListRow icon="auto-fix" title="Category rules" description="How spends get auto-categorized" onPress={go('/categories/rules')} />
          <ListRow
            icon="calendar-sync-outline"
            title="Recurring & bills"
            description="Rent, EMI, SIP, salary, subscriptions"
            onPress={go('/recurring')}
          />
          {members.length > 1 ? (
            <ListRow
              icon="account-switch-outline"
              title="Between you"
              description="Paid for each other, sent and paid back"
              onPress={go('/between')}
            />
          ) : null}
        </ListGroup>
      </Animated.View>

      <Animated.View entering={enter(3)}>
        <ListGroup title="Bring money in">
          <ListRow
            icon="message-badge-outline"
            title="Bank SMS auto-capture"
            description={!sms.on ? 'Off · add spends from bank SMS automatically' : sms.pending ? 'Waiting for your review' : 'On'}
            badge={sms.pending || undefined}
            onPress={go('/sms')}
          />
          <ListRow icon="message-text-outline" title="Paste a bank message" description="Bank, card or UPI SMS" onPress={go('/import/text')} />
          <ListRow icon="bank-transfer-in" title="Import a statement" description="Excel or CSV from net banking" onPress={go('/import/statement')} />
          <ListRow icon="file-chart-outline" title="Import mutual funds" description="CAS statement from CAMS or KFintech" onPress={go('/import/cas')} />
          <ListRow
            icon="robot-outline"
            title="AI assistant"
            description={ai.enabled ? `On · ${ai.model}` : 'Off · help reading SMS and statements'}
            onPress={go('/settings/ai')}
          />
        </ListGroup>
      </Animated.View>

      <Animated.View entering={enter(4)}>
        <ListGroup title="This phone">
          <ListRow
            icon="palette-outline"
            title="Appearance & feel"
            description={`${appearance.mode === 'system' ? 'Follows the phone' : appearance.mode === 'dark' ? 'Dark' : 'Light'} · haptics ${appearance.haptics ? 'on' : 'off'}`}
            onPress={go('/settings/appearance')}
          />
          <ListRow
            icon="shield-lock-outline"
            title="Security & privacy"
            description="App lock, hide amounts, reminders"
            onPress={go('/settings/security')}
          />
          <ListRow
            icon={backupStale ? 'backup-restore' : 'cloud-check-outline'}
            title="Backup & export"
            description={backupDays === null ? 'Not backed up yet' : `Last backup ${backupDays === 0 ? 'today' : `${backupDays} days ago`}`}
            right={backupStale ? <Icon name="alert-circle" size={20} color={p.warning} /> : undefined}
            onPress={go('/settings/backup')}
          />
          <ListRow
            icon="sync"
            title="Family sync"
            description={peers.length ? `With ${peers.map((x) => x.name).join(', ')}` : 'Share with your partner’s phone'}
            onPress={go('/settings/sync')}
          />
        </ListGroup>
      </Animated.View>

      <View style={styles.footer}>
        <BrandMark size={28} />
        <Text style={[type.bodySm, { color: p.inkMuted, textAlign: 'center' }]}>
          Family Money {Constants.expoConfig?.version ?? ''}
          {'\n'}Works fully offline. Your data is encrypted on this phone and only leaves it in files you choose to share.
        </Text>
      </View>
    </ScrollView>
  );
}

function Tile({
  icon,
  title,
  caption,
  figure,
  href,
  wide,
}: {
  icon: string;
  title: string;
  caption: string;
  figure?: ReactNode;
  href: Href;
  wide?: boolean;
}) {
  const p = useTokens();
  return (
    <Pressable
      onPress={go(href)}
      scaleTo={0.96}
      style={[styles.tile, wide && styles.tileWide, { backgroundColor: p.surface, borderColor: p.hairline }]}
      accessibilityLabel={`${title}. ${caption}`}
    >
      <View style={[styles.tileIcon, { backgroundColor: p.mode === 'dark' ? alpha(p.lime, 0.14) : p.lime }]}>
        <Icon name={icon} size={20} color={p.mode === 'dark' ? p.lime : p.onLime} />
      </View>
      <View style={{ gap: 2, flex: wide ? 1 : undefined }}>
        <Text style={[type.titleSm, { color: p.ink }]} numberOfLines={1}>
          {title}
        </Text>
        {figure}
        <Text style={[type.bodySm, { color: p.inkMuted }]} numberOfLines={2}>
          {caption}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: layout.screenMargin, gap: layout.sectionGap, maxWidth: layout.maxWidth, width: '100%', alignSelf: 'center' },
  family: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: layout.cardPadding, gap: space.lg },
  familyTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  members: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  member: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: radius.pill },
  groupTitle: { marginLeft: 4 },
  bento: { flexDirection: 'row', flexWrap: 'wrap', gap: layout.gutter },
  tile: {
    flexBasis: '45%',
    flexGrow: 1,
    minHeight: 132,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg,
    gap: space.md,
  },
  tileWide: { flexBasis: '100%', minHeight: 0, flexDirection: 'row', alignItems: 'center' },
  tileIcon: { width: 40, height: 40, borderRadius: radius.sm + 2, alignItems: 'center', justifyContent: 'center' },
  footer: { alignItems: 'center', gap: space.md, paddingTop: space.lg, paddingHorizontal: space.lg },
});
