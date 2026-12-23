// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import journal from './meta/_journal.json';
import m0000 from './0000_init.sql';
import m0001 from './0001_goals_networth.sql';
import m0002 from './0002_debt_planner.sql';
import m0003 from './0003_insurance.sql';
import m0004 from './0004_tax_saver.sql';
import m0005 from './0005_sms_inbox.sql';
import m0006 from './0006_between_members.sql';

  export default {
    journal,
    migrations: {
      m0000,
m0001,
m0002,
m0003,
m0004,
m0005,
m0006
    }
  }
  