import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { List, Text, useTheme } from 'react-native-paper';

import { Card, Icon, muted } from '@/ui/components';
import { useQuery } from '@/ui/data';
import { useTabBarInset } from '@/ui/tab-bar';
import { listPeers } from '@/sync/family-sync';
import { daysSinceBackup } from '@/platform/startup';
import { captureSettings, pendingCount } from '@/repos/sms-inbox';
import { aiSettings } from '@/ai/settings';

export default function More() {
  const bottomInset = useTabBarInset();
  const theme = useTheme();
  const peers = useQuery(listPeers);
  const backupDays = useQuery(daysSinceBackup);
  const sms = useQuery((s) => ({ on: captureSettings(s).enabled, pending: pendingCount(s) }));
  const ai = useQuery(aiSettings);

  const item = (title: string, description: string, icon: string, href: Href) => (
    <List.Item
      title={title}
      description={description}
      titleStyle={{ fontWeight: '600' }}
      left={() => (
        <View style={[styles.icon, { backgroundColor: theme.colors.primaryContainer }]}>
          <Icon name={icon} color={theme.colors.primary} size={22} />
        </View>
      )}
      right={(p) => <List.Icon {...p} icon="chevron-right" />}
      onPress={() => router.push(href)}
    />
  );

  return (
    <ScrollView contentContainerStyle={[styles.screen, { paddingBottom: bottomInset }]} style={{ backgroundColor: theme.colors.background }}>
      <Text variant="labelLarge" style={styles.group}>
        Family
      </Text>
      <Card padded={false}>
        {item('Family & members', 'Names, month start day, this phone', 'account-group-outline', '/settings/family')}
        {item(
          'Family sync',
          peers.length ? `Synced with ${peers.map((p) => p.name).join(', ')}` : 'Share data with your partner’s phone',
          'sync',
          '/settings/sync',
        )}
      </Card>

      <Text variant="labelLarge" style={styles.group}>
        Plan & grow
      </Text>
      <Card padded={false}>
        {item('Cash-flow forecast', 'Month-end balance and what is safe to spend today', 'chart-timeline-variant', '/forecast')}
        {item('Insights', 'Month in review, weekend habits, raises, subscriptions', 'lightbulb-on-outline', '/insights')}
        {item('Financial health', 'Your score: savings, emergency fund, loans, insurance, investing', 'heart-pulse', '/health')}
        {item('Goals', 'Emergency fund, house, education, retirement', 'flag-checkered', '/goals')}
        {item('Net worth & investments', 'Mutual funds, FDs, PPF, gold, property; returns', 'chart-areaspline', '/networth')}
        {item('Insurance', 'Term & health cover: is it enough? Premium reminders', 'shield-account-outline', '/insurance')}
        {item('Tax helper', 'Old vs new regime, 80C, 80D & NPS: what to invest by 31 March', 'file-percent-outline', '/tax')}
        {item('Debt planner', 'Loans & cards: payoff date, prepayments, avalanche vs snowball', 'bank-minus', '/debts')}
        {item('Calculators', 'SIP, FD, RD, PPF, EMI, FIRE, retirement, inflation', 'calculator-variant-outline', '/calculators')}
      </Card>

      <Text variant="labelLarge" style={styles.group}>
        Money setup
      </Text>
      <Card padded={false}>
        {item('Accounts', 'Bank, cash, cards, wallets', 'bank-outline', '/accounts')}
        {item('Categories', 'Rename, recolor or add your own', 'shape-outline', '/categories')}
        {item('Category rules', 'Auto-categorizing: your rules, fill in missing categories', 'auto-fix', '/categories/rules')}
        {item('Recurring & bills', 'Rent, EMI, SIP, salary, subscriptions', 'calendar-sync-outline', '/recurring')}
      </Card>

      <Text variant="labelLarge" style={styles.group}>
        Your data
      </Text>
      <Card padded={false}>
        {item(
          'Backup & export',
          backupDays === null ? 'Not backed up yet' : `Last backup ${backupDays === 0 ? 'today' : `${backupDays} days ago`}`,
          'backup-restore',
          '/settings/backup',
        )}
        {item(
          'Bank SMS auto-capture',
          !sms.on ? 'Off · add spends from bank SMS automatically' : sms.pending ? `${sms.pending} to review` : 'On',
          'message-badge-outline',
          '/sms',
        )}
        {item('Add from SMS', 'Paste bank, card or UPI messages', 'message-text-outline', '/import/text')}
        {item('Import bank statement', 'Excel or CSV from net banking', 'bank-transfer-in', '/import/statement')}
        {item(
          'AI assistant',
          ai.enabled ? `On · ${ai.model}` : 'Off · AI help for bank SMS and statement files (free models too)',
          'robot-outline',
          '/settings/ai',
        )}
        {item('Security & privacy', 'App lock, hide amounts, reminders', 'shield-lock-outline', '/settings/security')}
      </Card>

      <Text variant="bodySmall" style={[muted(theme), styles.footer]}>
        Family Money {Constants.expoConfig?.version ?? ''} · Works fully offline. Your data is encrypted on this phone and only
        leaves it in files you choose to share.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 8, paddingBottom: 48, maxWidth: 720, width: '100%', alignSelf: 'center' },
  group: { marginTop: 12, marginLeft: 4 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  footer: { textAlign: 'center', marginTop: 24, paddingHorizontal: 16 },
});
