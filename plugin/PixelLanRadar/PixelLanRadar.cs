using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Timers;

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
internal record PlayerDto(int u, int tm, bool a, float x, float y, float z, float yaw);
internal record BombDto(string s, int? u, float x, float y, float z);
internal record FrameDto(int v, string map, List<PlayerDto> players, BombDto? bomb);

/// <summary>
/// Sends player positions, sides and view direction to the PixelLan app a few times per second.
/// Only connection IDs (userid) leave the server, never SteamIDs. The app decides what is public.
/// </summary>
public class PixelLanRadar : BasePlugin, IPluginConfig<RadarConfig>
{
    public override string ModuleName => "PixelLanRadar";
    public override string ModuleVersion => "1.0.0";
    public override string ModuleAuthor => "PixelLan";
    public override string ModuleDescription => "Live radar for the PixelLan public scoreboard";

    public RadarConfig Config { get; set; } = new();

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(1) };
    private static readonly JsonSerializerOptions Json = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    private Uri? _url;
    private int _inFlight;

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
    }

    private void Tick()
    {
        if (_url is null || Interlocked.CompareExchange(ref _inFlight, 1, 0) != 0) return;
        string body;
        try
        {
            body = JsonSerializer.Serialize(Collect(), Json);
        }
        catch
        {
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
                using var _ = await Http.PostAsync(url, content);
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

    private static FrameDto Collect()
    {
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
            players.Add(new PlayerDto(userId, team, c.PawnIsAlive, o.X, o.Y, o.Z, pawn.EyeAngles.Y));
        }
        return new FrameDto(1, Server.MapName, players, FindBomb(pawnOwners));
    }

    private static BombDto? FindBomb(Dictionary<uint, int> pawnOwners)
    {
        var planted = Utilities.FindAllEntitiesByDesignerName<CPlantedC4>("planted_c4").FirstOrDefault(e => e.IsValid);
        if (planted?.AbsOrigin is { } p) return new BombDto("planted", null, p.X, p.Y, p.Z);

        var c4 = Utilities.FindAllEntitiesByDesignerName<CC4>("weapon_c4").FirstOrDefault(e => e.IsValid);
        if (c4 is null) return null;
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
