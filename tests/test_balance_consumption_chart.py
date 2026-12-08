import pandas as pd
from unittest.mock import patch

from src.services import plot_dashboard


def frame():
    return pd.DataFrame({
        '日期': pd.to_datetime(['2025-01-31', '2025-02-28']),
        '现金及现金等价物+股票': [1000., 900.],
        '支付宝资产': [1000., 900.], '银行卡资产': [0., 0.],
        '微信资产': [0., 0.], '股票资产': [0., 0.],
        '期间支出': [300., 400.], '日均支出': [30., 40.],
        '实际消费': [100., 0.], '日均消费': [10., 0.],
    })


def chart_for(df):
    with patch.object(plot_dashboard.plot_module, 'load_balance_sheet', return_value=df):
        return plot_dashboard._build_balance_dashboard_chart()


def test_consumption_chart_prefers_new_fields_and_keeps_zero():
    chart = chart_for(frame())
    series = {s['name']: s for s in chart['option']['series']}
    assert series['月消费']['data'] == [['2025-01-31', 100.], ['2025-02-28', 0.]]
    spending = series['月消费']
    assert spending['type'] == 'line' and spending['id'] == 'monthly-spending' and spending['yAxisIndex'] == 1
    assert spending['showSymbol'] and not spending['smooth'] and not spending['connectNulls']
    assert series['现金及现金等价物+股票']['type'] == 'line'
    assert {'实际消费', '日均消费', '日均支出'}.isdisjoint(series)


def test_consumption_chart_supports_legacy_headers():
    chart = chart_for(frame().drop(columns=['实际消费', '日均消费']))
    series = {s['name']: s for s in chart['option']['series']}
    assert [p[1] for p in series['月消费']['data']] == [300., 400.]


def test_consumption_chart_does_not_replace_missing_new_values_with_gross_spend():
    df = frame()
    df.loc[1, ['实际消费', '日均消费']] = float('nan')
    chart = chart_for(df)
    series = {s['name']: s for s in chart['option']['series']}
    assert series['月消费']['data'] == [['2025-01-31', 100.], ['2025-02-28', None]]
    summaries = {s['label']: s['value'] for s in chart['summary']}
    assert summaries['最新月消费'] == '2025-02 · —'


def test_chart_sums_early_periods_once_and_shows_incomplete_current_month():
    df = frame().drop(columns=['日均支出', '日均消费'])
    today = pd.Timestamp.today().normalize()
    current = df.iloc[[0]].assign(日期=today, 实际消费=50.5)
    old = df.iloc[[0]].assign(日期=pd.Timestamp('2025-01-07'), 实际消费=3500.)
    chart = chart_for(pd.concat([df, current, old], ignore_index=True))
    monthly = next(s for s in chart['option']['series'] if s['name'] == '月消费')
    assert [p for p in monthly['data'] if p[1] is not None] == [
        ['2025-01-31', 3600.], ['2025-02-28', 0.], [str(today.date()), 50.5],
    ]
    assert chart['summary'][-1] == {'label': '本月已记录消费', 'value': f'{today:%Y-%m} · ¥50.50'}


def test_monthly_spending_by_posting_date_never_sums_daily_rates_or_forecasts():
    mod = plot_dashboard.plot_module
    df = pd.DataFrame({
        '日期': ['2025-03-01', '2025-01-02', '2025-01-31', '2025-02-27', '2025-02-28',
               '2025-03-12', '2025-03-20', '2025-04-30'],
        '实际消费': [0, 120, -20, 50, None, 999, 888, 900],
        '记录类型': ['实际'] * 5 + ['预测', '计划', '实际'],
        '期间支出': [1000] * 8,
        '日均消费': [800] * 8,
    })
    seen = mod.build_monthly_balance_spending(df, as_of='2025-03-21')
    assert list(seen['日期'].dt.strftime('%Y-%m-%d')) == ['2025-01-31', '2025-02-28', '2025-03-01']
    assert seen.loc[0, '月消费'] == 100
    assert pd.isna(seen.loc[1, '月消费'])
    assert seen.loc[2, '月消费'] == 0


def test_balance_lines_break_at_absent_months_without_daily_rate_header(tmp_path):
    df = frame().drop(columns=['日均支出', '日均消费'])
    df.loc[1, '日期'] = pd.Timestamp('2025-03-31')
    monthly = next(s for s in chart_for(df)['option']['series'] if s['name'] == '月消费')
    assert monthly['data'] == [['2025-01-31', 100.], ['2025-02-01', None], ['2025-03-31', 0.]]
    module = plot_dashboard.plot_module
    with patch.object(module, 'save_figure') as save, patch.object(module.plt, 'tight_layout'):
        module.plot_balance_sheet(df, output_dir=tmp_path)
        fig = save.call_args.args[0]
        try:
            assert fig.axes[0].get_ylabel() == '资产 (元)'
            assert fig.axes[1].get_ylabel() == '月消费 (元)'
            assert not fig.axes[1].patches
            line, = fig.axes[1].lines
            values = line.get_ydata()
            assert values[0] == 100. and pd.isna(values[1]) and values[2] == 0.
            assert line.get_marker() == 'o'
        finally:
            module.plt.close(fig)
