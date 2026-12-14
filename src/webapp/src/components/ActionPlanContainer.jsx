import { useState } from 'react';
import ActionPlan from './ActionPlan';
import ChatInterface from './ChatInterface';
import UsagePanel from './UsagePanel';
import { BarChart3, FileText } from 'lucide-react';
import { useDisplayLanguage } from '../context/DisplayLanguageContext.jsx';

export default function ActionPlanContainer({ isVisible = true }) {
  const { t } = useDisplayLanguage();
  const [subTab, setSubTab] = useState('plan');

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: subTab === 'usage' ? 'calc(100vh - 220px)' : 'auto',
        gap: '1rem',
        overflow: subTab === 'usage' ? 'hidden' : 'visible',
        boxSizing: 'border-box',
      }}
    >
      <div className="glass-segments">
        <button aria-pressed={subTab === 'plan'} onClick={() => setSubTab('plan')}>
          <FileText size={16} />
          {t('action_plan.tab.plan')}
        </button>
        <button aria-pressed={subTab === 'usage'} onClick={() => setSubTab('usage')}>
          <BarChart3 size={16} />
          {t('action_plan.tab.usage')}
        </button>
      </div>

      <div style={{ flex: subTab === 'usage' ? 1 : '0 0 auto', minHeight: 0, position: 'relative' }}>
        <div style={{ display: subTab === 'plan' ? 'block' : 'none' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <ActionPlan isVisible={isVisible && subTab === 'plan'} layoutMode="stacked" />
            <ChatInterface embedded />
          </div>
        </div>
        <div style={{ height: '100%', display: subTab === 'usage' ? 'block' : 'none' }}>
          <UsagePanel isVisible={isVisible && subTab === 'usage'} />
        </div>
      </div>
    </div>
  );
}
