using AmLobby.Platform;
using Xunit;

namespace AmLobby.Tests;

public class VdfTests
{
    [Fact]
    public void ParsesQuotedPairs()
    {
        var node = VdfNode.Parse("""
            "AppWorkshop"
            {
                "appid"    "570"
                "SizeOnDisk"   "4596979370"
            }
            """);

        var app = node!.Node("AppWorkshop");
        Assert.NotNull(app);
        Assert.Equal("570", app!.String("appid"));
        Assert.Equal("4596979370", app.String("SizeOnDisk"));
    }

    [Fact]
    public void ParsesNestedBlocks()
    {
        var node = VdfNode.Parse("""
            "AppWorkshop"
            {
                "WorkshopItemsInstalled"
                {
                    "1981302847"
                    {
                        "manifest" "2500753935594592708"
                    }
                    "2630173567"
                    {
                        "manifest" "2356786680687147840"
                    }
                }
            }
            """);

        var items = node!.Node("AppWorkshop")!.Node("WorkshopItemsInstalled");
        Assert.NotNull(items);
        Assert.Equal("2500753935594592708", items!.Node("1981302847")!.String("manifest"));
        Assert.Equal("2356786680687147840", items.Node("2630173567")!.String("manifest"));
        Assert.Equal(2, items.Nodes.Count());
    }

    [Fact]
    public void ParsesLibraryFoldersWrapper()
    {
        // This is the shape of LibraryFoldersV2: a wrapper block containing
        // numbered entries. Missing the wrapper is an easy and silent bug.
        var node = VdfNode.Parse("""
            "libraryfolders"
            {
                "0"
                {
                    "path"  "/home/user/.local/share/Steam"
                    "apps"  { "570"  "123" }
                }
                "1"
                {
                    "path"  "/data/SteamLibrary"
                }
            }
            """);

        var root = node!.Node("libraryfolders");
        Assert.NotNull(root);

        var paths = root!.Nodes
            .Select(kv => kv.Value.String("path"))
            .Where(p => p != null)
            .ToList();

        Assert.Equal(2, paths.Count);
        Assert.Contains("/data/SteamLibrary", paths);
    }

    [Fact]
    public void HandlesCommentsAndEscapes()
    {
        var node = VdfNode.Parse("""
            // leading comment
            "key"
            {
                "path"  "C:\\Program Files (x86)\\Steam"   // trailing comment
                "name"  "a \"quoted\" word"
            }
            """);

        Assert.Equal(@"C:\Program Files (x86)\Steam", node!.Node("key")!.String("path"));
        Assert.Equal("a \"quoted\" word", node.Node("key")!.String("name"));
    }

    [Fact]
    public void ReturnsNullForMissingKeys()
    {
        var node = VdfNode.Parse("\"a\" { \"b\" \"c\" }");
        Assert.Null(node!.Node("nope"));
        Assert.Null(node.String("nope"));
    }

    [Fact]
    public void EmptyInputYieldsNull()
    {
        Assert.Null(VdfNode.Parse(""));
        Assert.Null(VdfNode.Parse(null));
        Assert.Null(VdfNode.Parse("   \n  "));
    }
}

public class AddressRulesTests
{
    [Theory]
    [InlineData("1.2.3.4:27015")]
    [InlineData("game.example.com:27015")]
    [InlineData("a-b.c:1")]
    public void AcceptsValidAddresses(string address) =>
        Assert.True(AddressRules.IsValidServerAddress(address));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("no-port")]
    [InlineData("1.2.3.4:0")]
    [InlineData("1.2.3.4:70000")]
    [InlineData("0.0.0.0:27015")]
    [InlineData(":27015")]
    public void RejectsInvalidAddresses(string? address) =>
        Assert.False(AddressRules.IsValidServerAddress(address));

    [Theory]
    [InlineData("570", true)]
    [InlineData("1981302847", true)]
    [InlineData("0", true)]
    [InlineData("", false)]
    [InlineData("12a", false)]
    [InlineData("123456789012345678901", false)]
    [InlineData(null, false)]
    public void ValidatesNumericIds(string? value, bool expected) =>
        Assert.Equal(expected, AddressRules.IsNumericId(value));
}

public class SteamLayoutTests
{
    [Fact]
    public void ConvertsAccountIdToSteamId64()
    {
        // 76561199055011903 = base + 1094746175
        Assert.Equal("76561199055011903", SteamLayout.ToSteamId64(1094746175));
        Assert.Equal("1094746175", SteamLayout.AccountIdOf("76561199055011903"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not-a-number")]
    [InlineData("123")]
    public void RejectsNonSteamIds(string? value) =>
        Assert.Null(SteamLayout.AccountIdOf(value));

    [Fact]
    public void NormalizeTrimsTrailingSeparators()
    {
        var result = SteamLayout.Normalize("/data/SteamLibrary/");
        Assert.NotNull(result);
        Assert.False(result!.EndsWith('/'));
    }

    [Fact]
    public void NormalizeRejectsEmpty() => Assert.Null(SteamLayout.Normalize("  "));
}
