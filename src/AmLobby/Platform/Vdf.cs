namespace AmLobby.Platform;

/// <summary>
/// A minimal Valve KeyValues (VDF) reader.
///
/// Both platforms need this: <c>libraryfolders.vdf</c>, <c>loginusers.vdf</c>,
/// <c>appmanifest_*.acf</c> and <c>appworkshop_570.acf</c> are all KeyValues.
/// The format is a nested tree of <c>"key" "value"</c> pairs and <c>"key" { ... }</c>
/// blocks, with <c>//</c> line comments and quoted strings that may contain escapes.
/// </summary>
public sealed class VdfNode
{
    private readonly Dictionary<string, object> _values = new(StringComparer.OrdinalIgnoreCase);

    public IReadOnlyDictionary<string, object> Values => _values;

    /// <summary>A child block, or null when the key is absent or is a plain string.</summary>
    public VdfNode? Node(string key) =>
        _values.TryGetValue(key, out var v) ? v as VdfNode : null;

    /// <summary>A string value, or null when absent or a block.</summary>
    public string? String(string key) =>
        _values.TryGetValue(key, out var v) ? v as string : null;

    /// <summary>All direct children that are blocks, in file order.</summary>
    public IEnumerable<KeyValuePair<string, VdfNode>> Nodes =>
        _values.Where(kv => kv.Value is VdfNode)
               .Select(kv => new KeyValuePair<string, VdfNode>(kv.Key, (VdfNode)kv.Value));

    public static VdfNode? Parse(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var tokens = Tokenize(text);
        var index = 0;
        return ParseBlock(tokens, ref index);
    }

    public static VdfNode? ParseFile(string path)
    {
        try
        {
            return File.Exists(path) ? Parse(File.ReadAllText(path)) : null;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
    }

    private static VdfNode ParseBlock(List<string> tokens, ref int i)
    {
        var node = new VdfNode();
        while (i < tokens.Count)
        {
            var key = tokens[i++];

            if (key == "}")
                return node;

            if (i >= tokens.Count)
                break;

            if (tokens[i] == "{")
            {
                i++;
                var child = ParseBlock(tokens, ref i);
                node._values[key] = child;
            }
            else
            {
                node._values[key] = tokens[i++];
            }
        }
        return node;
    }

    /// <summary>
    /// Split into keys, values and braces. Quoted strings keep their spaces;
    /// bare words are accepted because some clients write unquoted values.
    /// </summary>
    private static List<string> Tokenize(string text)
    {
        var tokens = new List<string>();
        var i = 0;
        var n = text.Length;

        while (i < n)
        {
            var c = text[i];

            if (char.IsWhiteSpace(c)) { i++; continue; }

            // Comments: // to end of line (Steam also writes /* */ rarely, ignore).
            if (c == '/' && i + 1 < n && text[i + 1] == '/')
            {
                while (i < n && text[i] != '\n') i++;
                continue;
            }

            if (c == '{' || c == '}')
            {
                tokens.Add(c.ToString());
                i++;
                continue;
            }

            if (c == '"')
            {
                i++;
                var sb = new System.Text.StringBuilder();
                while (i < n && text[i] != '"')
                {
                    if (text[i] == '\\' && i + 1 < n)
                    {
                        var next = text[i + 1];
                        sb.Append(next switch
                        {
                            'n' => '\n',
                            't' => '\t',
                            '\\' => '\\',
                            '"' => '"',
                            _ => next,
                        });
                        i += 2;
                    }
                    else
                    {
                        sb.Append(text[i]);
                        i++;
                    }
                }
                i++; // closing quote
                tokens.Add(sb.ToString());
                continue;
            }

            // Unquoted token.
            var start = i;
            while (i < n && !char.IsWhiteSpace(text[i]) && text[i] != '{' && text[i] != '}') i++;
            if (i > start)
                tokens.Add(text[start..i]);
        }

        return tokens;
    }
}
