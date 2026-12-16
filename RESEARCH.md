# SWAY 手势与声音的现场反馈

怎样让第一次打碟的人听得出、也看得出，刚才那一下改变了什么？

## 搓碟和切音如何分工

[Crossfader 搓碟课程的公开示范片](https://wearecrossfader.co.uk/app/online-dj-courses/scratching)约 00:05.3–00:06.6 和 00:22–00:23.2 的俯拍中，左手手指张开放在唱片偏左处，沿着盘面切线来回推拉，还会短暂离开唱片。右手手指在中间靠下的横向推子附近，移动范围很小。视频能观察到动作方向和两手分工，无法量出手指的压力。

[Crossfader 的入门讲解](https://wearecrossfader.co.uk/blog/scratching-for-beginners/)把唱片往返的 Baby Scratch 和配合推子切音的 Transformer 分开练。SWAY 把前者映射为画面左半边的手掌上下移动，用短暂停留表示压碟，握拳或离开表示放手。右侧捏合后横移，控制本曲输出增益。SWAY 只有一个播放唱盘，因此这里模拟的是切音，不能在两首歌之间混音。停留时间和滑动距离是本项目的设计选择，仍需真人测试。

[Serato DJ Pro 的快捷键说明](https://support.serato.com/hc/en-us/articles/233087008-Keyboard-Shortcuts)将左右唱盘的播放暂停分别放在 W 和 S，左盘的 Cue 点用 1–5，右盘用 6–0。SWAY 保留原有的 W 回声和 S 底鼓，沿用数字键设置、调用 Cue 点的习惯，取 1–4 四个位置兼顾手机宽度。Z、X、C 是 SWAY 自定义的拉、推、切音快捷键。

## 下轮真机验证

分别在 iPhone Safari 和 Android Chrome 上，记录首次出现骨架所需的时间、十次单次上提动作的正确触发次数、空闲时的误触次数和收手后是否恢复原曲。再试横竖屏切换、另一只手入镜和昏暗光线。将镜头取流、识别手部、匹配动作、播放音效分开记录。样片与合成关键点测试无法替代真人验证。

## 影片观察

[MULT 分享的双手演奏视频](https://xhslink.com/o/A9iyzvMCle2)里，13.5–16.5 秒的画面中心只有一小团淡紫色波形在振动，外面罩着半透明圆环，四周大面积留黑。17–23 秒，中心仍在跳动，镜像排列的光点向深处延伸，波纹展开时能看清一排排点。24–29 秒，随着指尖捏合，高音退去，低音仍在。光点逐渐排成细竖纹，浅粉色从一侧铺满屏幕，只留下轻微起伏。手重新张开，亮音回来，色块退开。仅凭成片无法确定控制的是哪条音轨或哪种滤波器。

[UNIT9 为 Pacha Ibiza 制作的影片](https://archive.unit9.com/project/the-pacha-group-pacha-ibiza/)约 00:20，红樱桃在层层粉色折线中镜像重复。约 00:34，粉白粒子沿弧线流动，围出较暗的舞者轮廓。观众仍能从密集的光点中一眼认出主体。

## 创作者说明与现场静帧

[Max Cooper](https://www.yearningfortheinfinite.net/) 在现场用同一控制器调节滤波截止频率和多层画面的透明度。[Tendrils](https://epok.tech/work/tendrils/) 让粒子在速度场里留下痕迹，后来的粒子沿途改变方向。[Afterlife](https://www.notch.one/madewithnotch/afterlife/) 的团队把粒子、力场与三维几何结合，实时适配不同舞台。[404.zero 的现场照片与静帧](https://www.404zero.com/works/isotrp-live/)中，有的画面只用两道银白光边勾出纵深，有的用橘金颗粒铺满转角屏幕。

## SWAY 拟验证的交互

- **一手改音色，一手切节拍。** 一只手收拢时逐步滤去高频，让歌曲的实际波形收进主色块，保留随低音起伏的边缘。另一只手触发短循环，重复的光纹标出每一拍。参照 [Serato Loop Roll](https://support.serato.com/hc/en-us/articles/235208967-Loop-Roll)，松手就回到原曲此刻应当播放的位置。
- **两手各有一个光核。** 每只手的五个指尖牵引光丝，双手靠近时光核融合，分开时释放一圈涟漪。[MediaPipe](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker?tab=Web) 的关键点深度以手腕为原点。可用掌部在画面中的相对大小估计前后移动，需测试侧手、握拳会不会误触。

首次试玩时，先请参与者把声音变闷，再让鼓点短暂重复。观察他们能否分辨两只手的作用，以及松手后能否跟回原来的拍子。如果有人以为整首歌被静音，记录当时的手势和画面，再试着让色块边缘的低音波动更明显。

## 选歌与演奏之间

- [A24 Films 录屏](https://xhslink.com/o/kk75cygwyf)约 4 秒，光盘大小和角度沿斜线变化，左上角保留当前信息。约 30 秒能看到唱片转到侧面，选中的手绘圆圈仍停留在中间。SWAY 用相同的空间关系表现当前唱片和相邻曲目，切换时保持播放器可见。进入演奏时，歌曲封面分成五道横幅逐次打开。
- [Premotio 录屏](https://xhslink.com/o/80eCGFHG5ga)约 10–16 秒，悬起的卡片从圆环铺展成斜向网格。约 22–30 秒，左侧大字和箭头切换，右侧变成滚筒和散落的图片。SWAY 的 Index 用歌名做左侧导航，右边同一组封面在五种排列间移动。
- 试玩时先放一首歌，请参与者找另一首并查看封面，再进入混音。观察他们是否能分清当前播放和正在浏览的曲目，以及是否会误切歌。没有收集到真实反馈前，这些是待验证的交互选择。


## 演出页的粒子层次

- [Hingston Studio 的 Meduza Live](https://www.hingston.studio/work/meduza-live/) 展示了 Hï Ibiza 等场地的演出。蓝白色放射纹在紫色环境里形成清晰的轮廓，红光片段则只照亮斜切的一块区域。SWAY 把粒子集中在画面中部，给左右手操作区保留暗部。
- [Studio Moross 的 Defected at Pacha Ibiza](https://www.studiomoross.com/work/defected-at-pacha) 用同一套图形做重复、拉伸和深度变化。SWAY 保留每首歌的主形状，让分段的音乐重音触发脉冲、弯曲、折叠或散开。
- [Philipp Ries 的 Anyma 演出片段](https://philippries.com/project/anyma/) 并排展示了明暗、运动方向和场景纵深的变化。SWAY 让原曲负责整体空间，手势和鼓点负责局部光迹。可以让试玩者先只听一段，再交替打左、右鼓，观察他们能否指出哪些变化来自自己。
