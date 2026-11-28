'use strict';

const language = localStorage.getItem('lobby-language') === 'en' ? 'en' : 'zh';
const messages = `
AM游戏大厅 · Dota 2 自定义游戏|AM Game Lobby · Dota 2 Custom Games
大厅设置|Lobby settings
大厅标题|Lobby title
留空使用默认标题|Leave blank to use the default title
保存标题|Save title
昵称修改间隔（天）|Display name change interval (days)
保存昵称修改间隔|Save display name change interval
昵称修改间隔已保存。|Display name change interval saved.
昵称修改间隔至少为 1 天。|The display name change interval must be at least 1 day.
更新日志显示条数|Changelog entry limit
仅显示创意工坊第一页中有内容的更新。|Only updates with content on the first Workshop page are shown.
保存更新日志设置|Save changelog settings
更新日志显示条数已保存。|Changelog entry limit saved.
更新日志显示条数必须为非负整数。|Enter a non-negative whole number of changelog entries.
Steam 助手下载目录|Steam helper download directory
填写 COS 或 CDN 的 HTTPS 目录。留空使用大厅本地文件。|Enter the HTTPS directory for COS or CDN downloads. Leave it blank to serve local files.
保存下载目录|Save download directory
Steam 助手下载目录已保存。|Steam helper download directory saved.
请输入有效的 HTTPS 下载目录地址。|Enter a valid HTTPS download directory URL.
大厅标题已保存。|Lobby title saved.
大厅标题最多 60 个字符，请使用单行文本。|Use a single line of up to 60 characters for the lobby title.
浏览 Dota 2 自定义房间，和好友一起游玩。|Browse Dota 2 custom rooms and play with friends.
主导航|Main navigation
AM游戏大厅|AM Game Lobby
选择游戏|Choose a game
选择要游玩的游戏，再进入对应的大厅。|Choose a game to open its lobby.
进入大厅|Open lobby
切换游戏|Switch game
切换到此游戏|Switch to this game
当前游戏|Current game
请先离开当前房间，再切换游戏。|Leave the current room before switching games.
你仍在原游戏的房间中。离开后可选择其他游戏。|You are still in your previous game's room. Leave it to choose another game.
请先离开当前房间。|Leave your current room first.
正在处理房间操作，请稍候。|A room action is in progress. Please wait.
游戏已切换，请重新打开操作。|The game has changed. Reopen this action.
正在加载游戏|Loading games
无法加载游戏|Unable to load games
暂无游戏|No games available
请稍后再回来查看。|Check back later.
请先选择游戏，再接受房间邀请。|Choose a game before accepting a room invitation.
好友列表|Friends list
有待处理的好友申请|You have pending friend requests
使用教程|Getting started
返回大厅|Back to lobby
教程步骤|Guide steps
注册与绑定|Register and link Steam
连接 Steam 助手|Connect the Steam helper
进入对局|Join a match
注册并绑定 Steam|Register and link your Steam account
点击网页右上角「注册账号」，设置登录名和密码。|Select Register in the top-right corner, then choose a username and password.
登录后在「账号设置」绑定 Steam，授权后设置大厅昵称。|After signing in, link Steam in Account settings and set your lobby display name.
账号设置 → 绑定 Steam|Account settings → Link Steam
打不开授权页面时，可用 UU 或其他加速器加速「Steam 商店」。|If the Steam authorization page does not open, select Steam Store in UU or another game accelerator.
安装并连接 Steam 助手|Install and connect the Steam helper
在「账号设置」点击「下载 Steam 助手」，确认下载后解压并运行。|In Account settings, confirm the Steam helper download, then extract the ZIP and run the helper.
steamHelperConnectionInstructions|回到网页点击「连接本机助手」，按浏览器提示允许访问本机网络(这个提示通常在浏览器页面左上角)。|Back in the lobby, select Connect local helper and allow local network access if your browser prompts you.
账号设置 → 下载 Steam 助手 → 连接本机助手|Account settings → Download Steam helper → Connect local helper
请确认本机登录的 Steam 账号与大厅绑定的账号一致。|Sign in on this PC with the Steam account linked to your lobby account.
选择游戏并进入对局|Choose a game and join a match
选择游戏后，可以快速匹配、创建或加入房间。|After choosing a game, use Quick match, create a room, or join an existing room.
对局启动后助手会自动连接，掉线时可在房间内点击「重连游戏」。|The helper connects automatically when the match starts. If you disconnect, select Reconnect in the room.
游戏大厅 → 快速匹配或创建房间|Game lobby → Quick match or create room
如果地图缺失或有更新，先在大厅点击「下载」或「更新」。|If the map is missing or out of date, select Download or Update in the lobby first.
上一步|Previous step
下一步|Next step
账号设置|Account settings
游玩|Play
语言|Language
查看邀请|View invites
DOTA 2 自定义游戏|DOTA 2 CUSTOM GAMES
浏览自定义房间，和好友组队开黑。|Browse custom rooms and team up with friends.
房间列表|Rooms
筛选房间|Filter rooms
公开房间|Public
私密房间|Private
刷新房间|Refresh rooms
更新日志|Changelog
正在读取更新日志…|Loading changelog…
更新日志暂不可用。|Changelog is temporarily unavailable.
暂无更新日志。|No changelog yet.
房间与小队|Room and party
房间聊天|Room chat
聊天消息，有未读消息|Chat message, unread messages
收起聊天|Collapse chat
聊天消息|Chat message
发送消息…|Send a message…
发送|Send
用好友 ID 添加好友，并在这里处理游戏邀请。|Add friends by ID and manage your invitations here.
管理大厅昵称和 Steam 绑定。|Manage your display name and Steam link.
关闭|Close
收到的邀请|Incoming invites
好友申请|Friend request
小队邀请|Party invite
房间邀请|Room invite
集结中|Gathering players
正在寻找服务器|Finding a server
正在启动专用服务器|Starting the game server
对局已启动|Match started
正在为房间分配可用服务器。|Allocating an available server for this room.
已分配服务器，正在启动对局。|A server was assigned and the match is starting.
Steam 玩家|Steam player
正在检查登录状态|Checking sign-in status
请稍候。|Please wait.
无法读取账号状态|Unable to load account status
重试|Retry
使用 Steam 登录后查看房间|Sign in with Steam to view rooms
使用 Steam 登录|Sign in with Steam
登录后查看房间|Sign in to view rooms
验证手机号并绑定 Steam，即可浏览和加入房间。|Verify your phone and link Steam to browse and join rooms.
登录大厅|Sign in
绑定 Steam 后进入大厅|Link Steam to enter the lobby
授权后，大厅会使用你的 Steam 头像。|Your Steam avatar will be used after authorization.
绑定 Steam|Link Steam
如果您无法访问 Steam，请使用 UU 加速器或其他加速器，选择「Steam 商店」进行加速。|If you can’t access Steam, use UU Game Booster or another accelerator and select Steam Store.
继续绑定|Continue linking
取消|Cancel
Steam 操作失败|Steam operation failed
浏览器拦截了 Steam 授权页面，请允许弹窗后重试。|Your browser blocked the Steam authorization tab. Allow pop-ups and try again.
Steam 账号格式无效。|Invalid Steam account ID.
本机 Steam 助手|Local Steam helper
本机客户端|Local client
蒸汽平台|Steam China
蒸汽平台登录|Steam China sign-in
Steam 登录|Steam sign-in
自动识别本机账号，无需密码|Detected from this PC, no password needed
设置本机 Steam 助手|Set up local Steam helper
本机 Steam 账号与大厅一致。|The local Steam account matches your lobby account.
首次运行后随 Windows 登录启动。浏览器首次连接时可能需要授权。|After setup, the helper starts when you sign in to Windows. Your browser may ask for permission on the first connection.
下载 Steam 助手|Download Steam helper
为什么需要 Steam 助手？|Why is the Steam helper needed?
识别本机正在使用 Steam 还是蒸汽平台，使用对应客户端进入对局。|Detects whether you are using Steam or Steam China and joins matches with the correct client.
在本机 Steam 客户端下载和更新 Dota 2 工坊地图。|Downloads and updates Dota 2 Workshop maps through your local Steam client.
核对本机登录的 Steam 账号与大厅绑定的账号，确保使用正确的账号游玩。|Checks that the Steam account signed in on this computer matches the account linked to the lobby.
助手如何运行|How the helper runs
助手是轻量托盘程序，在后台运行并随 Windows 登录启动。右键系统右下角的托盘图标，可打开大厅、退出或取消自动启动。|The helper runs in the background and starts when you sign in to Windows. Right-click its icon in the Windows notification area to open the lobby, quit, or turn off automatic startup.
首次请在网页点击「连接本机助手」，并在浏览器提示时允许访问本机网络。同一浏览器授权后会自动连接。|The first time, select Connect local helper on the website and allow local network access if prompted. The same browser connects automatically after permission is granted.
数据使用说明|Data use
steamHelperPrivacyNotice|助手通过本机连接向网页提供 SteamID、昵称、客户端类型和工坊安装信息。进行游戏操作时，网页会将用于校验的 SteamID 和地图版本提交给大厅服务，我们承诺不会收集任何用户的个人隐私信息。|The helper shares your SteamID, display name, client type, and Workshop installation details with the lobby page over a local connection. During gameplay actions, the page sends your SteamID and map version to the lobby server for verification.
继续下载|Continue to download
下载后请解压，并运行压缩包中的 Steam 助手。|After downloading, extract the ZIP and run the Steam helper inside.
Dota 2 需要 64 位 Windows 才能运行。|Dota 2 requires 64-bit Windows.
连接本机助手|Connect local helper
重新连接助手|Reconnect helper
助手版本|Helper version
Steam 助手有新版 {version}。|Steam helper {version} is available.
下载新版|Download update
为了确保游戏的正确性，您需要下载Steam助手，否则您无法进行游戏|To ensure the game works correctly, you must download the Steam helper before you can play.
请启动本机 Steam 助手并允许浏览器连接。|Start the local Steam helper and allow the browser to connect.
浏览器已阻止本机连接，请在站点设置中允许访问本机网络。|The browser blocked the local connection. Allow local network access in the site settings.
未检测到本机 Steam 登录账号，请先登录 Steam。|No active Steam account was found. Sign in to Steam first.
本机 Steam 账号与大厅绑定的账号不一致。|The local Steam account does not match the Steam account linked to your lobby account.
无法开始游戏。|You can't start the game.
未找到 Dota 2 安装清单 appworkshop_570.acf。|The Dota 2 appworkshop_570.acf manifest was not found.
本机尚未安装此地图。|This map is not installed on this PC.
工坊地图已是最新版本。|The Workshop map is up to date.
工坊地图有可用更新。|An update is available for this Workshop map.
正在检查地图版本…|Checking the map version…
暂时无法确认地图版本。|Could not verify the map version.
暂时无法确认地图版本，请稍后重试。|Could not verify the map version. Try again shortly.
请先选择游戏。|Choose a game first.
请先在 Steam 中安装此地图。|Install this map in Steam first.
请先在 Steam 中更新此地图。|Update this map in Steam first.
请先切换到对应的游戏。|Switch to the correct game first.
下载|Download
更新|Update
打开 Steam 下载|Open Steam Downloads
下载新版 Steam 助手|Download the latest Steam helper
请先下载新版 Steam 助手。|Download the latest Steam helper first.
Steam 正在下载地图，请稍候…|Steam is downloading the map…
未找到 Dota 2 安装，请先在 Steam 中安装 Dota 2。|Dota 2 was not found. Install Dota 2 in Steam first.
Steam 尚未完成地图下载，请检查 Steam 下载队列。|Steam has not finished downloading. Check the Steam download queue.
Steam 未能完成地图下载，请检查 Steam 下载队列后重试。|Steam could not finish downloading the map. Check Steam Downloads and try again.
Steam 助手正在处理另一张地图，请稍后重试。|The Steam helper is downloading another map. Try again shortly.
注册账号|Register
注册大厅账号|Create a lobby account
登录名|Username
设置登录名和密码|Set a username and password
登录名和密码已保存。|Username and password saved.
修改密码|Change password
当前密码|Current password
新密码|New password
确认新密码|Confirm new password
两次输入的新密码不一致。|The new passwords do not match.
registerConfirmPassword|确认密码|Confirm password
registerPasswordMismatch|两次输入的密码不一致。|The passwords do not match.
新密码需为 8–128 个字符。|Use 8–128 characters for the new password.
当前密码错误。|The current password is incorrect.
请先设置大厅账号的登录名和密码。|Set a username and password for your lobby account first.
密码已更新，请重新输入当前密码。|The password was updated. Enter your current password and try again.
密码已修改。|Password changed.
注册后需要绑定 Steam 账号。|Link your Steam account after registering.
注册大厅账号并绑定 Steam 后即可游玩。|Create a lobby account and link Steam to play.
大厅账号已注册，请绑定 Steam。|Lobby account created. Link your Steam account to continue.
该 Steam 账号尚未绑定大厅账号，请先注册大厅账号并绑定 Steam。|This Steam account is not linked. Register a lobby account and link Steam first.
请先退出当前大厅账号。|Sign out of your current lobby account first.
该大厅账号已设置登录名和密码。|This lobby account already has a username and password.
这个登录名已被使用。|This username is already taken.
登录名或密码错误。|Incorrect username or password.
请先登录大厅账号。|Sign in to your lobby account first.
登录名需为 3–32 位字母、数字、点、下划线或短横线，密码需为 8–128 个字符。|Use 3–32 characters for your username and 8–128 characters for your password. Usernames allow letters, digits, periods, underscores, and hyphens.
Steam 授权账号与选择绑定的账号不一致，请重试。|Steam authorized a different account from the one selected for linking. Try again.
设置大厅昵称|Set your display name
大厅中的其他玩家会看到你的昵称。|Other players in the lobby will see your display name.
设置昵称|Set name
我的账号|My account
访客|Guest
Steam 已绑定|Steam linked
待设置昵称|Display name required
待绑定 Steam|Steam link required
尚未登录|Signed out
登录|Sign in
快速匹配|Quick match
我的小队|My party
游戏|Game
暂不可玩|Unavailable
游戏介绍|Game overview
游戏介绍暂不可用。|Game overview is temporarily unavailable.
正在读取游戏介绍…|Loading game overview…
房间成员|Room members
打开 Steam 创意工坊|Open Steam Workshop
创建房间|Create room
无法加载房间|Unable to load rooms
该游戏当前不可玩|This game is unavailable
请选择其他游戏。|Choose another game.
正在加载房间|Loading rooms
上一页|Previous
下一页|Next
暂无房间|No rooms
没有找到使用此密码的房间。|No rooms match this password.
可以创建房间，或稍后刷新列表。|Create a room or refresh the list later.
未知地图|Unknown map
房间人数|Players in room
房间 ID|Room ID
切换房间|Switch room
返回我的房间|Back to my room
仅小队队长可以切换房间。|Only the party leader can switch rooms.
已离开原房间，加入失败：|Left your previous room. Could not join: 
已离开原房间，暂时无法确认加入结果，请刷新大厅。|Left your previous room. Refresh the lobby to check whether you joined.
加入|Join
验证手机号|Verify phone
账号|Account
开始游玩|Get started
完成账号设置后即可加入大厅。|Complete account setup to join the lobby.
已完成|Complete
未完成|Pending
房间信息|Room info
你还没有加入房间。|You have not joined a room.
开始对局|Start game
开局至少需要 {count} 人。|At least {count} players are required to start.
当前人数未达到该地图的最低开局要求。|There are too few players to start on this map.
无法确认房间地图，请刷新大厅。|Unable to identify the room's map. Refresh the lobby.
房间设置|Room settings
打乱成员|Shuffle players
取消匹配|Cancel matchmaking
离开房间|Leave room
我的房间|My room
正在查询房间状态…|Checking room status…
重连游戏|Reconnect to game
正在连接…|Connecting…
无法通过 Steam 助手连接服务器，请重试。|The Steam helper could not connect to the server. Try again.
desktopSteamTitle|本机 Steam|Local Steam
desktopSteamUnavailable|暂时无法读取本机 Steam 状态，请重新打开客户端。|Could not read the local Steam status. Reopen the client and try again.
workshopNeeds64Bit|当前是 32 位客户端，无法调用 Dota 2 的 64 位 Steam 接口。请改用 64 位客户端，或手动在 Steam 中订阅并下载地图。|This is a 32-bit build and cannot use Dota 2's 64-bit Steam interface. Use the 64-bit client, or subscribe to the map in Steam manually.
desktopSteamDetected|已识别本机 Steam 账号，可选择此账号进行绑定。|The local Steam account was detected and can be selected for linking.
desktopBindingAccount|检测到的本机 Steam 账号|Detected local Steam account
desktopBindingAuthorization|请在 Steam 授权窗口使用上面显示的账号登录。|Sign in to Steam with the account shown above when the authorization window opens.
desktopBindDetectedAccount|绑定本机账号|Link this Steam account
desktopBindAnotherAccount|绑定其他 Steam 账号|Link a different Steam account
desktopWorkshopBusy|正在更新另一张地图，请稍后重试。|Another map is being updated. Try again in a moment.
desktopConnectFailed|无法连接游戏服务器，请重试。|Could not connect to the game server. Try again.
desktopTutorialSteamTitle|确认本机 Steam 账号|Check your local Steam account
desktopTutorialSteamInstructions|请在本机登录 Steam 或蒸汽平台。客户端会在「账号设置」显示当前登录的账号。|Sign in to Steam or Steam China on this PC. The desktop client shows the active account in Account Settings.
desktopTutorialRunGame|对局启动后客户端会自动连接，掉线时可在房间内点击「重连游戏」。|The client connects automatically when the match starts. If you disconnect, select Reconnect in the room.
自动连接失败，请点击连接按钮重试。|Automatic connection failed. Click the connect button to retry.
等待 Dota 2 启动|Waiting for Dota 2 to start
Dota 2 启动后会自动连接服务器。|The lobby will connect automatically once Dota 2 starts.
Dota 2 启动超时，请在客户端启动后重试连接。|Dota 2 took too long to start. Try connecting again once it has started.
移出|Remove
房主|Host
邀请好友|Invite friends
邀请好友加入房间|Invite a friend to the room
邀请好友加入小队|Invite a friend to the party
选择好友|Choose a friend
暂无好友可邀请。|No friends to invite.
该好友已在你的小队中。|This friend is already in your party.
发送邀请|Send invitation
当前房间或小队已变更，请重新邀请。|The room or party changed. Start a new invitation.
删除好友|Remove friend
删除后，你们将从彼此的好友列表移除。|You will both be removed from each other's friends list.
确认删除|Confirm removal
已删除好友。|Friend removed.
暂无消息。|No messages yet.
你还没有小队|You have no party yet
正在加载小队|Loading party
创建小队|Create party
加入小队|Join party
小队成员|Party members
小队 ID|Party ID
小队 ID：{id}|Party ID: {id}
队长|Leader
在线|Online
离线|Offline
房间中|In room
游戏中|In game
Steam 昵称|Steam nickname
Steam 昵称暂不可用|Steam nickname unavailable
正在读取…|Loading…
离开小队|Leave party
解散小队|Disband party
复制小队 ID|Copy party ID
完成账号设置后添加好友|Complete account setup to add friends
接受|Accept
拒绝|Decline
拒绝所有|Decline all
邀请|Invite
正在加载好友…|Loading friends…
暂无好友。|No friends yet.
我的好友|My friends
添加好友|Add friend
导入 Steam 好友|Import Steam friends
正在读取 Steam 好友…|Loading Steam friends…
当前 Steam 显示名|Current Steam display name
Steam 显示名暂不可用|Steam display name unavailable
暂无可导入的 Steam 好友。|No Steam friends are available to import.
请选择要导入的 Steam 好友。|Select the Steam friends you want to import.
导入所选好友|Import selected friends
Steam 好友已导入。|Steam friends imported.
没有新的大厅好友可导入。|There are no new lobby friends to import.
无法读取 Steam 好友列表，请检查 Steam 好友列表是否公开。|Unable to read your Steam friends list. Check that it is public.
Steam 好友列表已变更，请重新选择。|Your Steam friends list has changed. Choose again.
邀入小队|Invite to party
邀入房间|Invite to room
暂无待处理邀请。|No pending invitations.
发出的邀请|Sent invites
我的好友 ID|My friend ID
复制好友 ID|Copy friend ID
Steam 头像暂不可用|Steam avatar unavailable
Steam 头像|Steam avatar
手机号|Phone number
好友 ID|Friend ID
复制|Copy
完成账号设置后可用|Available after account setup
大厅昵称|Display name
编辑昵称|Edit display name
绑定 Steam 后可设置|Available after linking Steam
同步 Steam 头像|Sync Steam avatar
Steam 头像已同步。|Steam avatar synced.
请重新登录后同步 Steam 头像。|Sign in again to sync your Steam avatar.
退出登录|Sign out
确认|Confirm
手机号登录|Sign in by phone
中国大陆手机号或含区号的国际号码|Mainland China number or international number with country code
短信验证码|SMS verification code
6 位验证码|6-digit code
发送验证码|Send code
首次验证会创建大厅账号。|Your first verification creates a lobby account.
已登录大厅。|Signed in to the lobby.
验证码已发送，5 分钟内有效。|Code sent. It expires in five minutes.
昵称|Display name
昵称长度为 2–20 个字符。|Use a display name of 2–20 characters.
昵称每{days}天只能修改1次。|You can change your display name once every {days} days.
昵称修改间隔未满。|The waiting period for changing your display name has not ended.
昵称已保存。|Display name saved.
保存昵称|Save name
当前游戏暂无可用地图。|There are no maps available for this game.
房间描述（选填）|Room description (optional)
地图|Map
地图设置|Map settings
正在读取地图…|Loading maps…
原始地图名|Original map name
中文名|Chinese name
英文名|English name
留空时显示原始地图名。|Leave blank to show the original map name.
最低开局人数|Minimum players
最低人数仅用于房主手动开始对局。|The minimum applies when the host starts the match manually.
最低开局人数须为 1–20 的整数。|Enter a whole number from 1 to 20 for the minimum player count.
保存地图设置|Save map settings
地图设置已保存。|Map settings saved.
请选择要保存的地图设置。|Choose the map settings to save.
地图列表已变更，请重新打开设置。|The map list changed. Reopen the map name settings.
地图显示名称最多 100 个字符，请使用单行文本。|Map display names must be on one line and at most 100 characters.
房间密码（选填）|Room password (optional)
对局即将开始|Match starting
房间已满，所有玩家接受后才会开始。|The room is full. The match starts once everyone accepts.
秒|sec
接受情况|Acceptance status
已接受，等待其他玩家…|Accepted. Waiting for other players…
已拒绝，正在返回房间…|Declined. Returning to the room.
已接受|Accepted
已拒绝|Declined
等待中|Waiting
全体已接受，正在开始对局。|Everyone accepted. Starting the match.
未在限定时间内接受，你已被移出房间。|You did not accept in time and were removed from the room.
有人未在限定时间内接受，已回到房间。|Not everyone accepted in time. Back to the room.
房主未接受，本次开局取消。|The host did not accept. This match was cancelled.
开始对局失败，请稍后重试。|The match could not start. Please try again later.
已拒绝本局。|You declined this match.
这一局的接受时间已经结束了。|The accept window for this match has ended.
你不在这个房间里。|You are not in this room.
房间已创建。|Room created.
已进入匹配房间。|Joined a matchmaking room.
开始匹配|Start matchmaking
房间密码（留空＝公开房间）|Room password (leave blank for a public room)
密码不能包含空格。|The password cannot contain spaces.
房间设置已保存。|Room settings saved.
没有需要保存的修改。|Nothing to save.
保存设置|Save settings
邀请已发送。|Invitation sent.
已接受邀请。|Invitation accepted.
已拒绝邀请。|Invitation declined.
已拒绝所有收到的邀请。|All received invitations were declined.
已退出登录。|Signed out.
已复制。|Copied.
复制内容|Copy value
内容|Value
完成|Done
查找私密房间|Find private room
房间密码|Room password
无密码|No password
密码暂不可用|Password temporarily unavailable
查找|Find
已加入房间。|Joined the room.
已离开房间。|Left the room.
正在分配专用服务器。|Allocating a game server.
等待所有玩家接受…|Waiting for all players to accept…
房间服务器地址无效，请刷新房间后重试。|The room's server address is invalid. Refresh the room and try again.
无法启动 Steam 客户端，请确认 Steam 已登录后重试。|Could not launch the Steam client. Make sure Steam is signed in and try again.
已取消匹配。|Matchmaking canceled.
成员顺序已打乱。|Players shuffled.
成员已移出房间。|Player removed from the room.
小队已创建。|Party created.
已加入小队。|Joined the party.
已离开小队。|Left the party.
所有成员都将离开当前小队。|All members will leave this party.
已解散小队。|Party disbanded.
成员已移出小队。|Player removed from the party.
发送好友申请|Send friend request
接受房间邀请|Accept room invite
房间密码（私密房间需要）|Room password (required for private rooms)
加入房间|Join room
已使用 Steam 登录大厅。|Signed in with Steam.
Steam 已绑定，头像已同步。|Steam is linked and your avatar was synced.
Steam 账号已验证。|Steam account verified.
Steam 身份已验证。|Steam identity verified.
管理大厅|Lobby administration
维护可在大厅游玩的创意工坊游戏。|Manage the Workshop games available in the lobby.
正在读取管理员状态…|Checking administrator status…
管理员登录|Administrator sign-in
创建管理员账号|Create administrator account
管理员初始化码可在大厅服务的启动日志中查看。|Find the setup code in the lobby server startup log.
初始化码|Setup code
用户名|Username
密码|Password
创建管理员|Create administrator
添加游戏|Add game
创意工坊 ID|Workshop ID
可玩|Playable
保存游戏|Save game
支持的游戏|Supported games
上移|Move up
下移|Move down
请选择上移或下移。|Choose Move up or Move down.
未找到该游戏。|Game not found.
展示顺序已保存。|Display order saved.
已停用|Disabled
创意工坊|Workshop
停用|Disable
启用|Enable
游戏已保存。|Game saved.
同步信息|Sync info
创意工坊信息已同步。|Workshop information synced.
暂时无法同步全部创意工坊信息，请稍后重试。|Could not sync all Workshop information. Try again shortly.
请求失败，请稍后重试。|Request failed. Try again later.
上游服务暂不可用，请稍后重试。|The upstream service is unavailable. Try again later.
不能邀请自己。|You cannot invite yourself.
仅当前小队的队长可以邀请好友。|Only the party leader can invite friends.
仅当前房间的房主可以邀请好友。|Only the room host can invite friends.
房间已开始游戏，无法邀请好友。|You can't invite friends after the game starts.
暂时无法确认房间可邀请好友，请稍后重试。|Could not confirm whether the room can invite friends. Try again shortly.
大厅尚未配置 Steam Web API Key，请联系管理员。|The Steam Web API key is missing. Contact an administrator.
大厅尚未配置短信登录服务。|SMS sign-in is unavailable.
大厅的短信服务类型无效，请联系大厅管理员。|The SMS provider is invalid. Contact an administrator.
对方已经是你的好友。|This player is already your friend.
已取消 Steam 授权。|Steam authorization canceled.
已有待处理的邀请，请查看邀请列表。|An invitation is already pending. Check your invites.
当前为测试模式，请使用 Steam 登录。|The lobby is in test mode. Sign in with Steam.
待处理的邀请已达上限。|The pending invitation limit was reached.
对方的小队邀请已达上限，请稍后再试。|This player has reached their party invitation limit. Try again later.
房间 ID 格式无效。|Invalid room ID.
房间密码过长。|The room password is too long.
找不到该好友 ID 对应的大厅玩家。|No lobby player was found for that friend ID.
找不到该邀请。|The invitation was not found.
操作过于频繁，请稍后再试。|Too many requests. Try again later.
无法确认房间的游戏，请刷新大厅。|Unable to identify the room's game. Refresh the lobby.
昵称需为 2–20 个字符，可使用汉字、字母、数字、下划线、间隔号和短横线。|Use 2–20 letters, numbers, underscores, middle dots or hyphens.
没有这个大厅操作。|Unknown lobby action.
游戏房间服务暂不可用，请稍后重试。|The room service is unavailable. Try again later.
游戏服务拒绝了操作。|The game service rejected the request.
游戏服务返回了无法识别的数据。|The game service returned an unreadable response.
玩家 ID 格式无效。|Invalid player ID.
短信服务发送失败，请稍后重试。|Could not send an SMS. Try again later.
管理员初始化码有误。|The administrator setup code is incorrect.
管理员已创建，请登录。|An administrator already exists. Sign in.
管理员用户名或密码错误。|Incorrect administrator username or password.
管理员用户名需要 3–32 位字母、数字、下划线或短横线，密码需要 12–128 个字符。|Use a 3–32 character username with letters, numbers, underscores or hyphens, and a 12–128 character password.
腾讯云短信发送失败，请稍后重试。|Tencent Cloud SMS could not send a message. Try again later.
该 Steam 账号已绑定其他大厅账号。|This Steam account is linked to another lobby account.
该大厅账号已绑定 Steam，不能解绑或更换。|This lobby account is already linked to Steam and cannot be unlinked or changed.
该游戏当前不可玩。|This game is not available for play.
请从大厅页面发送请求。|Send this request from the lobby page.
请先添加对方为好友。|Add this player as a friend first.
请先登录管理员账号。|Sign in as an administrator first.
请先绑定 Steam 账号。|Link your Steam account first.
请先设置大厅昵称。|Set your display name first.
请先验证手机号并登录。|Verify your phone and sign in first.
请刷新大厅后再加入房间。|Refresh the lobby before joining this room.
请求数据格式无效。|Invalid request data.
请输入 10 位好友 ID。|Enter a 10-character friend ID.
请输入 5 位小队 ID。|Enter a 5-digit party ID.
请输入 6 位验证码。|Enter the 6-digit code.
房间描述最多 64 个字符。|Room descriptions can be up to 64 characters.
请输入有效手机号，境外号码请加国家区号。|Enter a valid phone number with a country code for international numbers.
请输入有效的创意工坊 ID。|Enter a valid Workshop ID.
请输入消息。|Enter a message.
请选择地图。|Choose a map.
这个昵称已被使用。|This display name is already taken.
邀请已处理。|This invitation has already been handled.
邀请已过期，请对方重新发送。|This invitation expired. Ask the sender to resend it.
邀请的房间或小队已变更，请对方重新发送。|The room or party changed. Ask the sender to send another invitation.
邀请类型无效。|Invalid invitation type.
验证码发送过于频繁，请稍后再试。|Codes are being sent too often. Try again later.
验证码错误或已过期。|The code is incorrect or expired.
Steam 授权验证失败，请重新绑定。|Steam verification failed. Try linking again.
Steam 授权验证|Steam verification
Steam 头像接口|Steam avatar service
Steam 好友接口|Steam friends service
Steam 用户资料接口|Steam profile service
DNS 解析失败|DNS lookup failed
TLS 握手失败|TLS handshake failed
出站代理隧道失败|Proxy tunnel failed
响应格式无效|Invalid response format
未返回有效 Steam 头像|No valid Steam avatar returned
网络请求失败|Network request failed
请求超时|Request timed out
连接失败|Connection failed
客户端版本|Client version
检查更新|Check for updates
正在检查…|Checking…
正在检查更新…|Checking for updates…
已是最新版本|You are up to date
发现新版本|New version available
检查更新失败|Update check failed
必须更新|required
有新版本|New version
需要更新到|Update required
请保持 Dota 2 处于运行状态|Keep Dota 2 running
当前环境不支持版本检测。|Version check is not supported here.
版本检测失败，请稍后重试。|Version check failed. Please try again.
正在打开更新窗口…|opening the update window…
没能打开更新窗口，请重试。|Could not open the update window. Please try again.
失败（| failed (
）。|).
`.trim().split('\n');

// Keyed messages use key|zh|en. Legacy messages use zh|en.
const keyedTranslations = new Map();
const translations = new Map();
for (const line of messages) {
  const [key, text, english] = line.split('|');
  if (english === undefined) translations.set(key, text);
  else keyedTranslations.set(key, language === 'zh' ? text : english);
}

const markupPhrases = [...translations.keys()].sort((a, b) => b.length - a.length)
  .map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const phrasesPattern = new RegExp(markupPhrases.join('|'), 'g');

function t(value) {
  if (keyedTranslations.has(value)) return keyedTranslations.get(value);
  if (language === 'zh') return value;
  return translations.get(value) ?? String(value ?? '').replace(phrasesPattern, phrase => translations.get(phrase));
}

const localizeMarkup = html => language === 'en' ? html.replace(phrasesPattern, phrase => translations.get(phrase)) : html;
const protectContent = text => language === 'en' ? text.replace(/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/gu,
  char => '&#' + char.codePointAt(0) + ';') : text;

document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
document.title = t(document.title);

function localizeElements(root) {
  for (const element of root.querySelectorAll('[data-i18n]'))
    element.textContent = t(element.dataset.i18n || element.textContent);
  for (const [marker, attribute] of [['data-i18n-aria', 'aria-label'], ['data-i18n-placeholder', 'placeholder'], ['data-i18n-alt', 'alt']]) {
    for (const element of root.querySelectorAll(`[${marker}]`)) element.setAttribute(attribute, t(element.getAttribute(attribute)));
  }
}

localizeElements(document);
const languageSelect = document.getElementById('language-select');
if (languageSelect) {
  languageSelect.value = language;
  languageSelect.addEventListener('change', () => {
    localStorage.setItem('lobby-language', languageSelect.value);
    location.reload();
  });
}
