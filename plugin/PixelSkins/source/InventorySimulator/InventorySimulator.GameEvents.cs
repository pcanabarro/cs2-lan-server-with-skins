/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Ian Lucas. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

using CounterStrikeSharp.API.Core;

namespace InventorySimulator;

public partial class InventorySimulator
{
    public HookResult OnPlayerConnect(EventPlayerConnect @event, GameEventInfo _)
    {
        var player = @event.Userid;
        if (player != null && !player.IsBot)
            player.HandleConnect();
        return HookResult.Continue;
    }

    public HookResult OnPlayerConnectFull(EventPlayerConnectFull @event, GameEventInfo _)
    {
        var player = @event.Userid;
        if (player != null && !player.IsBot)
        {
            player.HandleConnect();
            WelcomePlayer(player);
        }
        return HookResult.Continue;
    }

    /// <summary>PixelSkins: tells who joins how to change skins.</summary>
    private void WelcomePlayer(CCSPlayerController player)
    {
        if (!ConVars.IsWsEnabled.Value || player.IsHLTV)
            return;
        // The chat is not on screen yet when the player finishes connecting.
        AddTimer(
            5f,
            () =>
            {
                if (!player.IsValid)
                    return;
                var url = UrlHelper.FormatUrl(ConVars.WsUrlPrintFormat.Value, ConVars.Url.Value);
                player.PrintToChat(Localizer["invsim.welcome", Rules.GetChatPrefix(), url]);
            }
        );
    }

    public HookResult OnPlayerSpawn(EventPlayerSpawn @event, GameEventInfo _)
    {
        var player = @event.Userid;
        if (player != null && !player.IsBot)
            player.HandleSpawn();
        return HookResult.Continue;
    }

    public HookResult OnPlayerDeathPre(EventPlayerDeath @event, GameEventInfo _)
    {
        var attacker = @event.Attacker;
        var victim = @event.Userid;
        if (attacker != null && victim != null)
        {
            var isAttackerValid = !attacker.IsBot && attacker.IsValid;
            var isVictimValid =
                (!ConVars.IsStatTrakIgnoreBots.Value || !victim.IsBot) && victim.IsValid;
            if (isAttackerValid && isVictimValid)
                attacker.IncrementWeaponStatTrak(@event.Weapon, @event.WeaponItemid);
        }
        return HookResult.Continue;
    }

    public HookResult OnRoundMvpPre(EventRoundMvp @event, GameEventInfo _)
    {
        var player = @event.Userid;
        if (player != null && !player.IsBot && player.IsValid)
            player.IncrementMusicKitStatTrak(@event);
        return HookResult.Continue;
    }

    public HookResult OnPlayerDisconnect(EventPlayerDisconnect @event, GameEventInfo _)
    {
        var player = @event.Userid;
        if (player != null && !player.IsBot)
            player.HandleDisconnect();
        return HookResult.Continue;
    }
}
