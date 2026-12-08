const ENGLISH_TEXT = {
  '体重 / 体脂率 / 脂肪质量趋势': 'Weight / Body Fat / Fat Mass Trend',
  '保留现有计算口径，用交互式多轴折线替代多张静态体重图。':
    'Keep the current calculation method, but replace several static weight charts with one interactive multi-axis line chart.',
  '作息趋势': 'Sleep Schedule Trend',
  '把主睡眠的入睡时间和起床时间放到同一条时间轴上，并按起床当天归属，直接看作息是提前还是后移。':
    'Place bedtime and wake time on the same time axis, bucketed by wake-up day, so schedule drift is visible directly.',
  '每日时间分配': 'Daily Time Allocation',
  '把睡眠、手机屏幕和剩余时间放进同一张可缩放堆叠图里，替代原始静态柱状图。':
    'Sleep, phone screen time, and remaining hours are stacked into one zoomable chart instead of a static bar plot.',
  '手机屏幕时间 vs 剩余时间': 'Phone Screen Time vs Remaining Time',
  '保留原始数值与均线，对比屏幕占用和当天可支配时间的相对变化。':
    'Compare raw values and moving averages to see how phone screen time changes against discretionary time.',
  '时间均线 vs 目标': 'Time Averages vs Targets',
  '把睡眠、屏幕和剩余时间放进同一个目标对照图，直接看长期偏离方向。':
    'Put sleep, screen time, and remaining hours against targets in one chart to show long-term deviation.',
  '距离目标的差距': 'Gap to Targets',
  '把三条时间目标统一换算成偏差值，负值和正值的变化会更直观。':
    'Convert the three time targets into deviation values so positive and negative movement is easier to read.',
  '目标达成率雷达图': 'Goal Achievement Radar',
  '保留原来的达成率口径，但把它做成交互式雷达图，便于一眼看结构性短板。':
    'Keep the existing achievement scoring method, but render it as an interactive radar chart to expose structural gaps.',
  '同时对比全部历史、近30天和最新一天的目标达成率，避免把长期平均误看成当天表现。':
    'Compare all-history, last-30-day, and latest-day goal achievement so long-term averages are not mistaken for daily performance.',
  'HHH 频率分布': 'HHH Frequency Distribution',
  '把历史散点直接做成交互式频率图，悬浮即可看具体时间点和强度。':
    'Render historical points as an interactive frequency chart so each timestamp and intensity is available on hover.',
  'HHH 间隔趋势': 'HHH Interval Trend',
  '把每次间隔天数直接拉成可对比折线，更适合看节奏是否在收敛或发散。':
    'Plot interval days as comparable lines to show whether the rhythm is tightening or spreading out.',
  '按真实日期展示每次间隔，左右轴分别承载两类节奏，避免小间隔被长间隔压扁。':
    'Plot each interval on its actual date, with separate axes for the two rhythms so long gaps do not flatten short intervals.',
  '资产与支出': 'Assets and Spending',
  '资产与消费': 'Assets and Consumption',
  '资产按原记录日期画线；月消费按记账月份连成折线，使用右轴。本月仅计已记录金额，缺失不补零。':
    'Assets are plotted on their recorded dates. The right-axis line shows spending by booking month. This month includes only recorded amounts; missing months break the line.',
  '把总资产、分账户资产和实际消费、日均消费放进同一张可筛选图，而不是只看一张静态资金曲线。':
    'Combine total assets, account-level assets, actual consumption, and daily consumption into one filterable chart instead of one static balance curve.',
  '把总资产、分账户资产和日均支出放进同一张可筛选图，而不是只看一张静态资金曲线。':
    'Combine total assets, account-level assets, and daily spending into one filterable chart instead of one static balance curve.',
  '跑步配速-心率耦合': 'Running Pace and Heart Rate Coupling',
  '把配速、心率与距离放在同一时间轴上，直接观察节奏变化时心肺负荷是否同步变化。':
    'Put pace, heart rate, and distance on one timeline to see whether cardio load moves with pace changes.',
  '跑步技术结构': 'Running Form Structure',
  '把配速、心率、距离和 HRC 放在同一时间轴上；跑姿和 HRC 的详细趋势可以在上方切换。':
    'Compare pace, heart rate, distance, and HRC on one timeline. Switch views for detailed running form or HRC trends.',
  '把单次用时、步频、步幅放在一起，更容易看清动作结构是否稳定，而不是只看单一配速。':
    'Combine duration, cadence, and stride length to judge running form stability beyond pace alone.',
  '这里按速度 ÷ 心率计算 HRC，单位是 m/beat。数值越高，表示单位心搏支持的前进效率越高。':
    'HRC is calculated as speed divided by heart rate, in m/beat. Higher values mean each heartbeat supports more forward movement.',
  '暂无心率数据，HRC 暂不计算。其他跑步指标照常显示。':
    'No heart rate data is recorded, so HRC is unavailable. Other running metrics remain visible.',
  '蛙泳趋势': 'Breaststroke Trend',
  '按场次查看蛙泳距离、每 100 米配速、心率与 HRC（游速 ÷ 心率）。缺失指标留空。':
    'View distance, pace per 100 m, heart rate, and HRC (swim speed ÷ heart rate) by session. Missing metrics are left blank.',
  '暂无可绘制的蛙泳记录': 'No breaststroke records to plot.',

  '体重 (kg)': 'Weight (kg)',
  '体脂率 (%)': 'Body Fat (%)',
  '脂肪质量 (kg)': 'Fat Mass (kg)',
  '体重': 'Weight',
  '平均体重': 'Average Weight',
  '体脂率': 'Body Fat',
  '平均体脂率': 'Average Body Fat',
  '脂肪质量': 'Fat Mass',
  '时间': 'Time',
  '小时': 'Hours',
  '距离目标的差值 (小时)': 'Difference from Target (hours)',
  '睡眠时间': 'Sleep Duration',
  '平均睡眠时间': 'Average Sleep Duration',
  '目标睡眠时间 8h': 'Target Sleep 8h',
  '平均睡眠时间 - 8h': 'Average Sleep Duration - 8h',
  '手机屏幕使用时间': 'Phone Screen Time',
  '手机屏幕时间': 'Phone Screen Time',
  '平均手机屏幕使用时间': 'Average Phone Screen Time',
  '目标屏幕时间 4h': 'Target Screen Time 4h',
  '平均手机屏幕使用时间 - 4h': 'Average Phone Screen Time - 4h',
  '剩余时间': 'Remaining Time',
  '平均剩余时间': 'Average Remaining Time',
  '目标剩余时间 12h': 'Target Remaining Time 12h',
  '平均剩余时间 - 12h': 'Average Remaining Time - 12h',
  '入睡时间': 'Bedtime',
  '起床时间': 'Wake Time',
  '目标达成率': 'Goal Achievement',
  '目标雷达': 'Goal Radar',
  '全部历史平均': 'All-History Average',
  '近30天平均': 'Last 30 Days Average',
  '最新一天': 'Latest Day',
  '历史综合达成率': 'Historical Overall Achievement',
  '近30天综合达成率': 'Last 30 Days Overall Achievement',
  '最新一天综合达成率': 'Latest Day Overall Achievement',
  '频次': 'Count',
  '性生活': 'Sex',
  '自慰': 'Masturbation',
  '第 N 次行为': 'Nth Activity',
  '间隔天数': 'Interval Days',
  '性生活间隔（天）': 'Sex Interval (days)',
  '自慰间隔（天）': 'Masturbation Interval (days)',
  '资产 (元)': 'Assets (RMB)',
  '月消费 (元)': 'Monthly Spending (RMB)',
  '月消费': 'Monthly Spending',
  '资产 / 消费 (元)': 'Assets / Consumption (RMB)',
  '日均支出 (元/天)': 'Daily Spending (RMB/day)',
  '日均消费 (元/天)': 'Daily Consumption (RMB/day)',
  '当月收入': 'Monthly Income',
  '现金及现金等价物+股票': 'Cash and Equivalents + Stocks',
  '预测期末现金+股票': 'Projected Month-End Cash + Stocks',
  '支付宝资产': 'Alipay Assets',
  '银行卡资产': 'Bank Card Assets',
  '微信资产': 'WeChat Assets',
  '股票资产': 'Stocks',
  '日均支出': 'Daily Spending',
  '实际消费': 'Actual Consumption',
  '日均消费': 'Daily Consumption',
  '配速 (min/km)': 'Pace (min/km)',
  '心率 (bpm)': 'Heart Rate (bpm)',
  '距离 (km)': 'Distance (km)',
  '距离 (m)': 'Distance (m)',
  '配速 (min/100 m)': 'Pace (min/100 m)',
  '配速 Pace (min/km)': 'Pace (min/km)',
  '心率 Heart Rate (bpm)': 'Heart Rate (bpm)',
  '距离 Distance (km)': 'Distance (km)',
  '用时 (min)': 'Duration (min)',
  '步频 (spm)': 'Cadence (spm)',
  '步幅 (m)': 'Stride (m)',
  '用时 Duration (min)': 'Duration (min)',
  '步频 Cadence (spm)': 'Cadence (spm)',
  '步幅 Stride (m)': 'Stride (m)',

  '最新体重': 'Latest Weight',
  '最新体脂率': 'Latest Body Fat',
  '最新脂肪质量': 'Latest Fat Mass',
  '最近入睡': 'Latest Bedtime',
  '最近起床': 'Latest Wake Time',
  '平均入睡': 'Average Bedtime',
  '平均起床': 'Average Wake Time',
  '近45条平均入睡': 'Bedtime Mean (Last 45 Records)',
  '近45条平均起床': 'Wake-Time Mean (Last 45 Records)',
  '样本天数': 'Sample Days',
  '平均睡眠': 'Average Sleep',
  '平均屏幕时间': 'Average Screen Time',
  '性生活总次数': 'Total Sex Count',
  '自慰总次数': 'Total Masturbation Count',
  '性生活平均间隔': 'Average Sex Interval',
  '自慰平均间隔': 'Average Masturbation Interval',
  '最新总资产': 'Latest Total Assets',
  '最新月消费': 'Latest Monthly Spending',
  '本月已记录消费': 'Spending Recorded This Month',
  '最新日均支出': 'Latest Daily Spending',
  '最新实际消费': 'Latest Actual Consumption',
  '最新日均消费': 'Latest Daily Consumption',
  '最新配速': 'Latest Pace',
  '最新距离': 'Latest Distance',
  '总跑量': 'Total Distance',
  '总跑步时间': 'Total Running Time',
  '最新心率': 'Latest Heart Rate',
  '最近用时': 'Latest Duration',
  '最近蛙泳距离': 'Latest Breaststroke Distance',
  '最近蛙泳配速': 'Latest Breaststroke Pace',
  '最近蛙泳心率': 'Latest Breaststroke Heart Rate',
  '平均步频': 'Average Cadence',
  '平均步幅': 'Average Stride',
  '计算/估算步幅': 'Calculated/Estimated Stride',
  '最新 HRC': 'Latest HRC',
  '最佳 HRC': 'Best HRC',
  '对应心率': 'Matching Heart Rate',

  '跑步主图存在未完整提取的记录': 'Running main chart has incompletely extracted records',
  '部分跑步记录缺少距离或用时，或包含明确异常值。请核对 Time.xlsx「记录」页的运动原文后刷新图表。':
    'Some running records lack distance or duration, or contain an explicit anomalous value. Check the exercise text on the Records sheet in Time.xlsx, then refresh charts.',
  '跑步技术结构存在未完整提取的记录': 'Running form chart has incompletely extracted records',
  '部分记录的用时、步频或步幅数值需要核对。请核对 Time.xlsx「记录」页的运动原文后刷新图表。':
    'Some recorded duration, cadence, or stride values need review. Check the exercise text on the Records sheet in Time.xlsx, then refresh charts.',
  'HRC 分析存在未完整提取的记录': 'HRC analysis has incompletely extracted records',
  '部分记录的距离、用时或已记录心率需要核对，未计入 HRC 趋势。请核对 Time.xlsx「记录」页的运动原文。':
    'Some recorded distance, duration, or heart rate values need review and are excluded from HRC trends. Check the exercise text on the Records sheet in Time.xlsx.',
  '已排除的异常跑步记录': 'Excluded anomalous running records',
  '这些异常记录未计入相应跑步趋势。请核对 Time.xlsx「记录」页的运动原文。':
    'These anomalous records are excluded from the affected running trends. Check the exercise text on the Records sheet in Time.xlsx.',
  '这些记录未参与时间类图表计算。请修改 Excel 源数据后刷新 Plots 页面。':
    'These rows were excluded from time charts. Fix the Excel source data, then refresh the Plots page.',
  '关键字段异常': 'key field invalid',
  '时间数据无效': 'invalid time data',
  '未知': 'unknown',
  '未知日期': 'unknown date',
  '空': 'empty',
};

function isEnglishLanguage(language) {
  return String(language || '').toLowerCase().startsWith('en');
}

function localizeIssueSubject(value) {
  const subject = String(value || '').trim();
  const subjects = {
    配速: 'pace',
    心率: 'heart rate',
    距离: 'distance',
    用时: 'duration',
    '用时/配速': 'duration/pace',
    步频: 'cadence',
    步幅: 'stride',
    HRC: 'HRC',
  };
  return subjects[subject] || localizePlotText(subject, 'en-US');
}

function localizePatternText(text) {
  if (text.includes('、')) {
    const parts = text.split('、');
    const localizedParts = parts.map((part) => localizePlotText(part, 'en-US'));
    if (localizedParts.some((part, index) => part !== parts[index])) {
      return localizedParts.join(', ');
    }
  }

  let match = text.match(/^近 (\d+) 天达成率$/);
  if (match) {
    return `Last ${match[1]} Days Achievement`;
  }

  match = text.match(/^(\d+)次均值$/);
  if (match) {
    return `${match[1]}-Sample Average`;
  }

  match = text.match(/^(\d+)次$/);
  if (match) {
    return `${match[1]} ${Number(match[1]) === 1 ? 'time' : 'times'}`;
  }

  match = text.match(/^已跳过 (\d+) 条异常时间数据$/);
  if (match) {
    return `Skipped ${match[1]} anomalous time rows`;
  }

  match = text.match(/^其余 (\d+) 条异常记录已省略，请直接检查 Excel 源数据。$/);
  if (match) {
    return `${match[1]} more anomalous rows are hidden. Inspect the Excel source data directly.`;
  }

  match = text.match(/^其余 (\d+) 条异常记录已省略，请核对 Time\.xlsx「记录」页的运动原文。$/);
  if (match) {
    return `${match[1]} more anomalous records are hidden. Check the exercise text on the Records sheet in Time.xlsx.`;
  }

  match = text.match(/^缺少 (.+)$/);
  if (match) {
    return `Missing ${localizeIssueSubject(match[1])}`;
  }

  match = text.match(/^心率异常值 (\d+)$/);
  if (match) {
    return `Abnormal heart rate ${match[1]}`;
  }

  match = text.match(/^距离 < 1 km（(.+)）$/);
  if (match) {
    return `Distance < 1 km (${localizeUnitText(match[1])})`;
  }

  match = text.match(/^配速 > 10:00\/km（当前 (.+)\/km）$/);
  if (match) {
    return `Pace > 10:00/km (current ${match[1]}/km)`;
  }

  match = text.match(/^用时超出阈值（上限 (.+)，当前 (.+)）$/);
  if (match) {
    return `Duration exceeds threshold (limit ${localizeUnitText(match[1])}, current ${localizeUnitText(match[2])})`;
  }

  match = text.match(/^(.+)：睡眠时间 (.+)，手机屏幕使用时间 (.+)，原因：(.+)$/);
  if (match) {
    const [, date, sleep, screen, reason] = match;
    return `${localizePlotText(date, 'en-US')}: sleep time ${localizePlotText(sleep, 'en-US')}, phone screen time ${localizePlotText(screen, 'en-US')}, reason: ${localizePlotText(reason, 'en-US')}`;
  }

  match = text.match(/^(.+)：(.+)；原文：(.+)$/);
  if (match) {
    const [, date, issue, source] = match;
    return `${localizePlotText(date, 'en-US')}: ${localizePlotText(issue, 'en-US')}; source: ${localizePlotText(source, 'en-US')}`;
  }

  return null;
}

function localizeUnitText(text) {
  return text
    .replace(/\/天/g, '/day')
    .replace(/(\d+(?:\.\d+)?)\s*天/g, '$1 days')
    .replace(/(\d+(?:\.\d+)?)\s*小时(\d{1,2})\s*分钟/g, '$1 h $2 min')
    .replace(/(\d+(?:\.\d+)?)\s*小时(\d{1,2})\s*分/g, '$1 h $2 min')
    .replace(/(\d+(?:\.\d+)?)\s*小时/g, '$1 hours')
    .replace(/(\d+(?:\.\d+)?)\s*分钟/g, '$1 min')
    .replace(/(\d+(?:\.\d+)?)\s*分(\d{1,2})\s*秒/g, '$1 min $2 sec');
}

export function localizePlotText(value, language) {
  if (!isEnglishLanguage(language) || typeof value !== 'string') {
    return value;
  }

  if (ENGLISH_TEXT[value]) {
    return ENGLISH_TEXT[value];
  }

  const patternText = localizePatternText(value);
  if (patternText) {
    return patternText;
  }

  return localizeUnitText(value);
}

function localizeObject(value, language) {
  if (Array.isArray(value)) {
    return value.map((item) => localizeObject(item, language));
  }

  if (!value || typeof value !== 'object') {
    return localizePlotText(value, language);
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entryValue]) => [
      localizePlotText(key, language),
      localizeObject(entryValue, language),
    ]),
  );
}

function localizeSummaryItem(item, language) {
  if (!item || typeof item !== 'object') {
    return localizePlotText(item, language);
  }

  return {
    ...item,
    label: localizePlotText(item.label, language),
    value: localizePlotText(item.value, language),
    text: localizePlotText(item.text, language),
    unit: localizePlotText(item.unit, language),
    suffix: localizePlotText(item.suffix, language),
  };
}

export function localizePlotChart(chart, language) {
  if (!isEnglishLanguage(language) || !chart || typeof chart !== 'object') {
    return chart;
  }

  return {
    ...chart,
    title: localizePlotText(chart.title, language),
    description: localizePlotText(chart.description, language),
    message: localizePlotText(chart.message, language),
    error: localizePlotText(chart.error, language),
    summary: Array.isArray(chart.summary)
      ? chart.summary.map((item) => localizeSummaryItem(item, language))
      : chart.summary,
    option: localizeObject(chart.option || {}, language),
  };
}

function localizeWarning(warning, language) {
  if (!isEnglishLanguage(language) || !warning || typeof warning !== 'object') {
    return warning;
  }

  return {
    ...warning,
    title: localizePlotText(warning.title, language),
    message: localizePlotText(warning.message, language),
    detail: localizePlotText(warning.detail, language),
    details: Array.isArray(warning.details)
      ? warning.details.map((detail) => localizePlotText(detail, language))
      : warning.details,
    rows: Array.isArray(warning.rows)
      ? warning.rows.map((row) => localizePlotText(row, language))
      : warning.rows,
  };
}

export function localizePlotWarnings(warnings, language) {
  if (!Array.isArray(warnings)) {
    return [];
  }

  return warnings.map((warning) => localizeWarning(warning, language));
}
