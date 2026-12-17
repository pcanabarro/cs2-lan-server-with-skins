using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Memory;
using CounterStrikeSharp.API.Modules.Timers;
using Microsoft.Extensions.Logging;

namespace PixelLanRadar;

/// <summary>Written by PixelLan Host at every server start (configs/plugins/PixelLanRadar/PixelLanRadar.json).</summary>
public class RadarConfig : BasePluginConfig
{
    /// <summary>http://127.0.0.1:&lt;port&gt;/radar/&lt;token&gt; on the app. Empty = the plugin stays quiet.</summary>
    [JsonPropertyName("Url")] public string Url { get; set; } = "";

    /// <summary>Time between frames. 250 ms = 4 frames per second; the page interpolates in between.</summary>
    [JsonPropertyName("IntervalMs")] public int IntervalMs { get; set; } = 250;
}

// Short property names: one frame is ~0.5 KB with 10 players. Format "v": 1, parsed by app/src/core/live/radar.ts.
// b = seconds the player stays blinded by a flashbang (left out when not blind).
internal record PlayerDto(int u, int tm, bool a, float x, float y, float z, float yaw, float? b);
internal record BombDto(string s, int? u, float x, float y, float z);
// Grenades. k: smoke, fire, flash, he, decoy. s: "fly" (in the air), "on" (smoke cloud, burning fire), "pop" (just exploded).
// i = entity index (fly/on) or explosion number (pop). t = seconds since the smoke opened. p = flames [x, y].
internal record EffectDto(int i, string k, string s, int tm, float x, float y, float z, float? t = null, List<int[]>? p = null);
internal record FrameDto(int v, string map, List<PlayerDto> players, BombDto? bomb, List<EffectDto> fx);

/// <summary>
/// Sends player positions, sides and view direction to the PixelLan app a few times per second.
/// Only connection IDs (userid) leave the server, never SteamIDs. The app decides what is public.
/// </summary>
public class PixelLanRadar : BasePlugin, IPluginConfig<RadarConfig>
{
    public override string ModuleName => "PixelLanRadar";
    public override string ModuleVersion => "1.1.2";
    public override string ModuleAuthor => "PixelLan";
    public override string ModuleDescription => "Live radar for the PixelLan public scoreboard";

    public RadarConfig Config { get; set; } = new();

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(1) };
    private static readonly JsonSerializerOptions Json = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    private Uri? _url;
    private int _inFlight;

    /// <summary>The host has the radar off (the app answers "X-Radar: off"): one frame every few seconds, to notice when it is back on.</summary>
    private const int PausedMs = 3000;
    private long _pausedUntil;

    /// <summary>Explosions last an instant: repeated for a second so no frame lost on the way hides them.</summary>
    private const float PopSeconds = 1f;
    /// <summary>The smoke entity can outlive the cloud.</summary>
    private const float SmokeSeconds = 22f;
    private readonly List<(float At, EffectDto Effect)> _pops = new();
    private int _popId;
    /// <summary>Size of CInferno.m_firePositions.</summary>
    private const int MaxFlames = 64;
    private bool _errorLogged;

    public void OnConfigParsed(RadarConfig config)
    {
        Config = config;
        // Loopback only: the app refuses anything else anyway, and this keeps the token on this PC.
        _url = Uri.TryCreate(config.Url, UriKind.Absolute, out var url) && url.IsLoopback && url.Scheme == Uri.UriSchemeHttp ? url : null;
    }

    public override void Load(bool hotReload)
    {
        var seconds = Math.Clamp(Config.IntervalMs, 100, 2000) / 1000f;
        AddTimer(seconds, Tick, TimerFlags.REPEAT);
        RegisterEventHandler<EventFlashbangDetonate>((e, _) => Pop("flash", e.Userid, e.X, e.Y, e.Z));
        RegisterEventHandler<EventHegrenadeDetonate>((e, _) => Pop("he", e.Userid, e.X, e.Y, e.Z));
    }

    private HookResult Pop(string kind, CCSPlayerController? thrower, float x, float y, float z)
    {
        // Paused: nobody clears the list, so nothing goes in.
        if (Environment.TickCount64 < Interlocked.Read(ref _pausedUntil)) return HookResult.Continue;
        var team = thrower is { IsValid: true } ? thrower.TeamNum : 0;
        _pops.Add((Server.CurrentTime, new EffectDto(++_popId, kind, "pop", team, x, y, z)));
        return HookResult.Continue;
    }

    /// <summary>First error only: this runs 4 times per second.</summary>
    private void LogOnce(Exception ex)
    {
        if (_errorLogged) return;
        _errorLogged = true;
        Logger.LogError(ex, "Radar frame incomplete");
    }

    private void Tick()
    {
        if (_url is null || Environment.TickCount64 < Interlocked.Read(ref _pausedUntil)) return;
        if (Interlocked.CompareExchange(ref _inFlight, 1, 0) != 0) return;
        string body;
        try
        {
            body = JsonSerializer.Serialize(Collect(), Json);
        }
        catch (Exception ex)
        {
            LogOnce(ex);
            Interlocked.Exchange(ref _inFlight, 0);
            return;
        }
        var url = _url;
        // Game thread above (entity reads), network below: a slow or closed app never stalls the server.
        Task.Run(async () =>
        {
            try
            {
                using var content = new StringContent(body, Encoding.UTF8, "application/json");
                using var response = await Http.PostAsync(url, content);
                if (response.Headers.TryGetValues("X-Radar", out var state) && state.Contains("off"))
                    Interlocked.Exchange(ref _pausedUntil, Environment.TickCount64 + PausedMs);
            }
            catch
            {
                // App closed or restarting: drop the frame, the next one follows in 250 ms.
            }
            finally
            {
                Interlocked.Exchange(ref _inFlight, 0);
            }
        });
    }

    private FrameDto Collect()
    {
        var now = Server.CurrentTime;
        var players = new List<PlayerDto>();
        var pawnOwners = new Dictionary<uint, int>();
        foreach (var c in Utilities.GetPlayers())
        {
            if (c is null || !c.IsValid || c.IsHLTV || c.UserId is not int userId) continue;
            int team = c.TeamNum;
            if (team != 2 && team != 3) continue;
            var pawn = c.PlayerPawn.Value;
            if (pawn is null || !pawn.IsValid || pawn.AbsOrigin is not { } o) continue;
            pawnOwners[pawn.Index] = userId;
            var blind = c.PawnIsAlive ? pawn.BlindUntilTime - now : 0;
            players.Add(new PlayerDto(userId, team, c.PawnIsAlive, o.X, o.Y, o.Z, pawn.EyeAngles.Y, blind > 0.1f ? blind : null));
        }

        // One pass over the entities for the C4 and every grenade.
        var fx = new List<EffectDto>();
        BombDto? planted = null, loose = null;
        foreach (var e in Utilities.GetAllEntities())
        {
            if (!e.IsValid) continue;
            switch (e.DesignerName)
            {
                case "planted_c4":
                    if (planted is null && new CPlantedC4(e.Handle).AbsOrigin is { } p) planted = new BombDto("planted", null, p.X, p.Y, p.Z);
                    break;
                case "weapon_c4":
                    loose ??= LooseBomb(new CC4(e.Handle), pawnOwners);
                    break;
                case "smokegrenade_projectile":
                case "inferno":
                case "molotov_projectile":
                case "flashbang_projectile":
                case "hegrenade_projectile":
                case "decoy_projectile":
                    // A grenade that cannot be read is left out: players and C4 still go through.
                    try { AddGrenade(fx, e); }
                    catch (Exception ex) { LogOnce(ex); }
                    break;
            }
        }
        // The clock restarts with the map: anything "from the future" belongs to the previous one.
        _pops.RemoveAll(p => p.At > now || now - p.At > PopSeconds);
        fx.AddRange(_pops.Select(p => p.Effect));
        return new FrameDto(1, Server.MapName, players, planted ?? loose, fx);
    }

    private static void AddGrenade(List<EffectDto> fx, CEntityInstance e)
    {
        switch (e.DesignerName)
        {
            case "smokegrenade_projectile":
                var smoke = new CSmokeGrenadeProjectile(e.Handle);
                if (!smoke.DidSmokeEffect) AddFlying(fx, smoke, "smoke");
                else if (smoke.AbsOrigin is { } sp)
                {
                    var age = Math.Max(0, (Server.TickCount - smoke.SmokeEffectTickBegin) * Server.TickInterval);
                    if (age < SmokeSeconds) fx.Add(new EffectDto((int)smoke.Index, "smoke", "on", TeamOf(smoke), sp.X, sp.Y, sp.Z, age));
                }
                break;
            case "inferno":
                AddFire(fx, new CInferno(e.Handle));
                break;
            case "molotov_projectile":
                AddFlying(fx, new CBaseCSGrenadeProjectile(e.Handle), "fire");
                break;
            case "flashbang_projectile":
                AddFlying(fx, new CBaseCSGrenadeProjectile(e.Handle), "flash");
                break;
            case "hegrenade_projectile":
                AddFlying(fx, new CBaseCSGrenadeProjectile(e.Handle), "he");
                break;
            case "decoy_projectile":
                AddFlying(fx, new CBaseCSGrenadeProjectile(e.Handle), "decoy");
                break;
        }
    }

    private static int TeamOf(CBaseGrenade g) => g.Thrower.Value is { IsValid: true } pawn ? pawn.TeamNum : 0;

    private static void AddFlying(List<EffectDto> fx, CBaseGrenade g, string kind)
    {
        if (g.AbsOrigin is { } o) fx.Add(new EffectDto((int)g.Index, kind, "fly", TeamOf(g), o.X, o.Y, o.Z));
    }

    private static void AddFire(List<EffectDto> fx, CInferno fire)
    {
        if (fire.InPostEffectTime || fire.AbsOrigin is not { } o) return;
        // fire.FirePositions throws (the API has no arrays of Vector): read the same memory as x, y, z floats.
        var positions = Schema.GetFixedArray<float>(fire.Handle, "CInferno", "m_firePositions", MaxFlames * 3);
        var burning = fire.FireIsBurning;
        var count = Math.Min(fire.FireCount, Math.Min(MaxFlames, burning.Length));
        var flames = new List<int[]>();
        for (var i = 0; i < count; i++)
        {
            if (burning[i]) flames.Add([(int)positions[i * 3], (int)positions[i * 3 + 1]]);
        }
        if (flames.Count > 0) fx.Add(new EffectDto((int)fire.Index, "fire", "on", 0, o.X, o.Y, o.Z, null, flames));
    }

    private static BombDto? LooseBomb(CC4 c4, Dictionary<uint, int> pawnOwners)
    {
        var owner = c4.OwnerEntity;
        if (owner.IsValid && pawnOwners.TryGetValue(owner.Index, out var carrier))
        {
            // Carried: the weapon's own origin is not updated reliably, the app places it on the carrier.
            var pawn = owner.Value;
            if (pawn?.AbsOrigin is { } cp) return new BombDto("carried", carrier, cp.X, cp.Y, cp.Z);
        }
        return c4.AbsOrigin is { } d ? new BombDto("dropped", null, d.X, d.Y, d.Z) : null;
    }
}
