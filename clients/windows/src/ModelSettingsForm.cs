using System;
using System.Drawing;
using System.Net.Http;
using System.Threading;
using System.Windows.Forms;

namespace ZhiyiDesktop
{
    internal sealed class ModelSettingsForm : Form
    {
        private readonly CancellationTokenSource cancellation = new CancellationTokenSource();
        private readonly TextBox baseUrl;
        private readonly TextBox model;
        private readonly CheckBox vision;
        private bool advancedEdited;
        private bool populatingAdvanced;
        internal string LastStatus;
        internal ModelSettingsForm(ApiClient api, string serviceUrl)
        {
            Text = "知意 · AI 服务设置"; ClientSize = new Size(480, 464); FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false; MinimizeBox = false; TopMost = true; StartPosition = FormStartPosition.CenterParent;
            Font = Theme.Font(10.5f, FontStyle.Regular); BackColor = Theme.Paper; AutoScaleMode = AutoScaleMode.None;

            // 创建可滚动的容器
            var scroll = new Panel { Dock = DockStyle.Fill, AutoScroll = true };

            // 保持原始控件和坐标
            var titleLabel = new Label { Text = "连接你的 AI 服务", Bounds = new Rectangle(24, 22, 430, 34), Font = Theme.Font(16, FontStyle.Bold), ForeColor = Theme.Ink };
            var state = new Label { Text = "正在检查本机配置…", Bounds = new Rectangle(24, 68, 432, 110), Padding = new Padding(12), BackColor = Theme.PaleGreen, ForeColor = Theme.Ink, Font = Theme.Font(11, FontStyle.Bold) };
            var keyLabel = new Label { Text = "新 API 密钥（已有密钥不会回显）", Bounds = new Rectangle(24, 196, 432, 26), ForeColor = Theme.Ink };
            var key = new TextBox { Bounds = new Rectangle(24, 228, 432, 32), UseSystemPasswordChar = true, MaxLength = 256, AccessibleName = "AI 模型 API 密钥" };
            var descriptionLabel = new Label { Text = "两种验证都会实际调用 AI 服务。新密钥验证通过后才写入本机 .env；失败不会覆盖原配置。", Bounds = new Rectangle(24, 276, 432, 52), ForeColor = Theme.Muted };
            var save = new Button { Text = "验证并保存新密钥", Bounds = new Rectangle(24, 342, 432, 42), FlatStyle = FlatStyle.Flat, BackColor = Theme.Green, ForeColor = Color.White, Enabled = false };
            var verify = new Button { Text = "验证已保存密钥", Bounds = new Rectangle(24, 396, 432, 42), FlatStyle = FlatStyle.Flat, BackColor = Color.White, ForeColor = Theme.Green, Enabled = false };
            var advancedToggle = new LinkLabel { Name = "advancedToggle", Text = "高级：自定义兼容服务地址与模型名", Bounds = new Rectangle(24, 450, 432, 26), LinkColor = Theme.Green, ActiveLinkColor = Theme.Green, VisitedLinkColor = Theme.Green, AccessibleName = "展开高级模型设置" };
            var advanced = new Panel { Name = "advancedPanel", Bounds = new Rectangle(24, 480, 432, 206), Visible = false };
            var presetLabel = new Label { Text = "服务商预设（可选）", Bounds = new Rectangle(0, 0, 432, 22), ForeColor = Theme.Muted };
            var preset = new ComboBox { Name = "presetBox", Bounds = new Rectangle(0, 24, 432, 28), DropDownStyle = ComboBoxStyle.DropDownList, AccessibleName = "模型服务商预设" };
            preset.Items.AddRange(new object[] {
                "保持当前 / 自定义",
                "DeepSeek 官方 (deepseek-flash)",
                "通义千问 DashScope (qwen-vl-max)",
                "智谱 GLM (glm-4v-flash)",
                "SiliconFlow (Qwen2.5-VL-72B)"
            });
            preset.SelectedIndex = 0;
            var baseUrlLabel = new Label { Text = "服务地址（HTTPS，不含账号与查询参数）", Bounds = new Rectangle(0, 60, 432, 22), ForeColor = Theme.Muted };
            baseUrl = new TextBox { Name = "baseUrlBox", Bounds = new Rectangle(0, 84, 432, 30), Text = "https://api.deepseek.com", AccessibleName = "自定义模型服务地址" };
            var modelLabel = new Label { Text = "模型名", Bounds = new Rectangle(0, 120, 200, 22), ForeColor = Theme.Muted };
            model = new TextBox { Name = "modelBox", Bounds = new Rectangle(0, 144, 300, 30), Text = "deepseek-flash", AccessibleName = "自定义模型名" };
            vision = new CheckBox { Name = "visionBox", Text = "该服务支持视觉输入（图片 / 视频帧）", Bounds = new Rectangle(0, 178, 432, 26), ForeColor = Theme.Ink, AccessibleName = "视觉输入支持" };
            preset.SelectedIndexChanged += delegate {
                if (preset.SelectedIndex == 1) { baseUrl.Text = "https://api.deepseek.com"; model.Text = "deepseek-flash"; vision.Checked = false; }
                else if (preset.SelectedIndex == 2) { baseUrl.Text = "https://dashscope.aliyuncs.com/compatible-mode/v1"; model.Text = "qwen-vl-max"; vision.Checked = true; }
                else if (preset.SelectedIndex == 3) { baseUrl.Text = "https://open.bigmodel.cn/api/paas/v4"; model.Text = "glm-4v-flash"; vision.Checked = true; }
                else if (preset.SelectedIndex == 4) { baseUrl.Text = "https://api.siliconflow.cn/v1"; model.Text = "Qwen/Qwen2.5-VL-72B-Instruct"; vision.Checked = true; }
            };
            baseUrl.TextChanged += delegate { if (!populatingAdvanced) advancedEdited = true; };
            model.TextChanged += delegate { if (!populatingAdvanced) advancedEdited = true; };
            vision.CheckedChanged += delegate { if (!populatingAdvanced) advancedEdited = true; };
            advanced.Controls.AddRange(new Control[] { presetLabel, preset, baseUrlLabel, baseUrl, modelLabel, model, vision });

            // 将控件添加到滚动容器
            scroll.Controls.AddRange(new Control[] { titleLabel, state, keyLabel, key, descriptionLabel, save, verify, advancedToggle, advanced });

            // 设置可滚动内容的总高度（最后一个控件的底部 + 边距）
            scroll.AutoScrollMinSize = new Size(0, 500); // toggle.Bottom + margin
            advancedToggle.LinkClicked += delegate { ToggleAdvanced(); };

            // 将滚动容器添加到窗体
            Controls.Add(scroll);

            Shown += async delegate {
                try {
                    ModelSettingsStatus status = await api.ModelSettingsState(serviceUrl, null, cancellation.Token);
                    if (!IsDisposed) {
                        ApplyModelStatus(status);
                        state.Text = status.StatusText;
                        state.ForeColor = status.StatusText.StartsWith("验证成功") ? Theme.Green : Theme.Ink;
                    }
                } catch (Exception error) { if (!IsDisposed) { state.Text = Describe(error); state.ForeColor = Color.Firebrick; } }
                finally { if (!IsDisposed) save.Enabled = verify.Enabled = true; }
            };
            EventHandler validate = async delegate(object sender, EventArgs args) {
                bool saved = sender == verify;
                if (!saved && String.IsNullOrWhiteSpace(key.Text)) { state.Text = "请填入新密钥，或点击「验证已保存密钥」。"; state.ForeColor = Color.Firebrick; scroll.ScrollControlIntoView(state); return; }
                save.Enabled = verify.Enabled = false; key.ReadOnly = true;
                state.ForeColor = Theme.Ink; state.Text = saved ? "正在验证已保存密钥…" : "正在验证新密钥，通过后保存…";
                scroll.ScrollControlIntoView(state);
                try {
                    string customBase = advanced.Visible && !String.IsNullOrWhiteSpace(baseUrl.Text) ? baseUrl.Text.Trim() : null;
                    string customModel = advanced.Visible && !String.IsNullOrWhiteSpace(model.Text) ? model.Text.Trim() : null;
                    bool? customVision = advanced.Visible ? (bool?)vision.Checked : null;
                    ModelSettingsStatus status = await api.ModelSettingsState(serviceUrl, saved ? null : key.Text.Trim(), cancellation.Token, saved, customBase, customModel, customVision);
                    if (!IsDisposed) {
                        advancedEdited = false;
                        ApplyModelStatus(status);
                        LastStatus = status.StatusText;
                        state.Text = status.StatusText;
                        state.ForeColor = Theme.Green;
                        if (!saved) key.Clear();
                    }
                } catch (Exception error) { if (!IsDisposed) { LastStatus = Describe(error); state.Text = LastStatus; state.ForeColor = Color.Firebrick; } }
                finally { if (!IsDisposed) { save.Enabled = verify.Enabled = true; key.ReadOnly = false; } }
            };
            save.Click += validate; verify.Click += validate;
            using (var graphics = Graphics.FromHwnd(IntPtr.Zero)) Scale(new SizeF(graphics.DpiX / 96f, graphics.DpiY / 96f));

            // 窗口显示后适配屏幕
            Shown += delegate { Theme.FitToScreen(this, Screen.FromControl(this).WorkingArea); };
        }
        internal void ApplyModelStatus(ModelSettingsStatus status)
        {
            if (status == null || advancedEdited) return;
            populatingAdvanced = true;
            try {
                if (!String.IsNullOrWhiteSpace(status.BaseUrl)) baseUrl.Text = status.BaseUrl;
                if (!String.IsNullOrWhiteSpace(status.Model)) model.Text = status.Model;
                vision.Checked = status.Vision;
            } finally {
                populatingAdvanced = false;
            }
        }
        private static string Describe(Exception error)
        {
            if (error is OperationCanceledException) return "验证等待超时。请重新打开设置检查状态，或再验证一次。";
            if (error is HttpRequestException) return "无法连接本机分析服务，请确认服务已启动及地址正确。";
            return error.Message;
        }
        internal void ToggleAdvanced()
        {
            var scroll = (Panel)Controls[0];
            var advanced = scroll.Controls["advancedPanel"] as Panel;
            var toggle = scroll.Controls["advancedToggle"] as LinkLabel;
            if (advanced == null || toggle == null) return;
            advanced.Visible = !advanced.Visible;
            toggle.Text = advanced.Visible ? "收起高级设置" : "高级：自定义兼容服务地址与模型名";
            scroll.AutoScrollMinSize = new Size(0, advanced.Visible ? 706 : 500);
            if (advanced.Visible) scroll.ScrollControlIntoView(advanced);
        }
        protected override void OnFormClosed(FormClosedEventArgs e) { cancellation.Cancel(); base.OnFormClosed(e); }
    }
}
